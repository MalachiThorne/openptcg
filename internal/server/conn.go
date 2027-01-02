package server

import (
	"bytes"
	"errors"
	"io"
	"net"
	"net/http"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/malachithorne/openptcg/internal/api"
)

// net/http refuses some requests before our code runs, and writes a plain text that no web page can read. It also accepts some that
// another program in front could understand differently. So this layer stands between it and the network:
//
//   - It looks at the head of each request before net/http does, and refuses what is not clear.
//   - It hides a lone % in the address from net/http, which would refuse it. The API has answers for that.
//   - It replaces every refusal that net/http writes by ours.
//
// What net/http can write by itself is listed in conn_test.go, and the test fails when a newer Go has more.

const (
	maxHead    = 16 << 10          // address and headers together, as in Node
	headTime   = time.Minute       // from the first byte of a request to the end of its headers
	lingerTime = time.Second       // for a visitor who still sends to read the last answer
	maxPiece   = 1 << 10           // the line with the size of a piece
	nonsense   = "refused\r\n\r\n" // net/http answers this with a 400, which Write replaces
	mostInARow = 20                // whole requests from one read of the network, see readHead
)

// listener puts the layer around each connection.
type listener struct{ net.Listener }

func (l listener) Accept() (net.Conn, error) {
	c, err := l.Listener.Accept()
	if err != nil {
		return nil, err // net/http looks at what kind of error it is.
	}
	return &conn{Conn: c}, nil
}

// next is what comes next from the visitor.
type next int

const (
	nextHead     next = iota // the first line of a request and its headers
	nextContent              // as many bytes as left says
	nextSize                 // the line with the size of a piece of content
	nextPieceEnd             // the end of the line behind a piece
	nextEnd                  // the empty line behind the last piece, and maybe headers in front of it
	nextNothing              // whatever comes is not read any more
)

// conn is used by one goroutine at a time, as net/http does it. Only the time limits can be set while another one reads.
type conn struct {
	net.Conn
	next     next
	left     int64  // of the content, or of a piece of it
	extra    int    // bytes of headers behind the content
	inPieces bool   // the content comes in pieces, each with its size in front
	held     []byte // arrived, but not looked at
	seen     int    // how much of held are whole lines
	inARow   int    // requests that were all there at once
	ready    []byte // looked at, for net/http to read
	status   int    // why the visitor is refused, and 0 as long as they are not

	lock     sync.Mutex
	limit    time.Time // for reading, as net/http wants it
	headEnds time.Time // when the head that has begun to arrive must be whole, and zero if none has
}

// Read gives net/http whole heads only, and never anything behind one in the same piece. So each head is looked at, also when several requests come at once.
func (c *conn) Read(p []byte) (int, error) {
	for {
		if len(c.ready) > 0 {
			n := copy(p, c.ready)
			c.ready = c.ready[n:]
			return n, nil
		}
		switch c.next {
		case nextHead:
			if n, err := c.readHead(p); n > 0 || err != nil {
				return n, err
			}
		case nextContent:
			if c.left > 0 {
				return c.readContent(p)
			}
			c.next = nextHead
			if c.inPieces {
				c.next = nextPieceEnd
			}
		case nextSize, nextPieceEnd, nextEnd:
			if err := c.readLine(); err != nil {
				return 0, err
			}
		case nextNothing:
			// While an answer is made, net/http reads a single byte to see whether the visitor is still there. It is too early for the end then.
			// Otherwise it wants the next request, and has sent all answers.
			if len(p) > 1 {
				if err := c.end(); err != nil {
					return 0, err
				}
			}
			return 0, io.EOF
		}
	}
}

// readHead returns without anything when the head is in ready.
func (c *conn) readHead(p []byte) (int, error) {
	if len(c.held) == 0 {
		c.inARow = 0
		n, err := c.Conn.Read(p)
		if n == 0 {
			return 0, err
		}
		// Almost always this is one whole head and nothing else. Then nothing is copied.
		if end, _, ok := endOfHead(p[:n], 0); ok && end == n {
			if f, ok := readFrame(p[:n]); ok && !f.isHidden {
				c.expect(f)
				return n, nil
			}
		}
		c.held, c.seen = append([]byte(nil), p[:n]...), 0
	}
	for {
		// The standard asks to pass over empty lines in front of a request.
		if begin := len(c.held) - len(bytes.TrimLeft(c.held, "\r\n")); begin > 0 {
			c.held, c.seen = c.held[begin:], 0
		}
		end, seen, ok := endOfHead(c.held, c.seen)
		c.seen = seen
		switch {
		case !ok:
			c.refuse(http.StatusBadRequest)
			return 0, nil
		case end > maxHead || end == 0 && len(c.held) > maxHead:
			c.refuse(http.StatusRequestHeaderFieldsTooLarge)
			return 0, nil
		case end > 0:
			if err := c.endHeadAt(time.Time{}); err != nil {
				return 0, err
			}
			if c.inARow++; c.inARow > mostInARow {
				// This is no protection: net/http answers one request at a time, so many of them cost no memory. It ends a connection as the TypeScript
				// server does when they are short, which test/server.test.ts asks for. Longer ones need several reads, and then the count begins again.
				c.next, c.held = nextNothing, nil
				return 0, nil
			}
			head := c.take(end)
			f, ok := readFrame(head)
			if !ok {
				c.refuse(http.StatusBadRequest)
				return 0, nil
			}
			if f.isHidden {
				head = hidePercent(head)
			}
			c.expect(f)
			c.ready = head
			return 0, nil
		}
		if len(c.held) > 0 && !c.isLimited() {
			if err := c.endHeadAt(time.Now().Add(headTime)); err != nil {
				return 0, err
			}
		}
		if err := c.hold(); err != nil {
			var late net.Error
			switch {
			case len(c.held) == 0 || c.isInterrupted():
				return 0, err // Nobody asked for anything, or net/http wants its turn. What is held stays.
			case errors.As(err, &late) && late.Timeout():
				c.refuse(http.StatusRequestTimeout)
				return 0, nil
			case errors.Is(err, io.EOF):
				c.refuse(http.StatusBadRequest)
				return 0, nil
			}
			return 0, err
		}
	}
}

func (c *conn) readContent(p []byte) (n int, err error) {
	if int64(len(p)) > c.left {
		p = p[:c.left]
	}
	if len(c.held) > 0 {
		n = copy(p, c.take(min(len(p), len(c.held))))
	} else {
		n, err = c.Conn.Read(p)
	}
	c.left -= int64(n)
	return n, err
}

// readLine reads what stands between pieces of content, and net/http reads it again.
func (c *conn) readLine() error {
	for {
		i := bytes.IndexByte(c.held, '\n')
		if i < 0 && len(c.held) <= maxPiece {
			if err := c.hold(); err != nil {
				return err
			}
			continue
		}
		line, ok := bytes.CutSuffix(c.held[:max(i+1, 0)], []byte("\r\n"))
		ok = ok && i <= maxPiece && !bytes.Contains(line, []byte("\r"))
		switch c.next {
		case nextSize:
			typed, _, _ := bytes.Cut(line, []byte(";"))
			n, err := strconv.ParseUint(string(typed), 16, 60) // far more than anybody can send
			if !ok || err != nil || len(typed) > 16 {
				c.refuseBehind("0\r\n\r\n")
				return nil
			}
			c.next, c.left, c.extra = nextContent, int64(n), 0
			if n == 0 {
				c.next = nextEnd
			}
		case nextPieceEnd:
			if !ok || len(line) > 0 {
				c.refuseBehind("\r\n0\r\n\r\n")
				return nil
			}
			c.next = nextSize
		default:
			if c.extra += i + 1; !ok || c.extra > maxHead {
				c.refuseBehind("\r\n")
				return nil
			}
			if len(line) > 0 {
				c.take(i + 1) // A header behind the content. Nobody here wants to know it.
				return nil
			}
			c.next = nextHead
		}
		c.ready = c.take(i + 1)
		return nil
	}
}

// refuseBehind ends the content of a request in the middle, because nobody could say where it ends and the next request begins. net/http gets the end that it waits for,
// answers the request, and then refuses what follows.
func (c *conn) refuseBehind(end string) {
	c.refuse(http.StatusBadRequest)
	c.ready = []byte(end + nonsense)
}

func (c *conn) expect(f frame) {
	c.inPieces, c.left, c.next = f.inPieces, f.length, nextHead
	switch {
	case f.inPieces:
		c.next = nextSize
	case f.length > 0:
		c.next = nextContent
	}
}

// refuse lets net/http answer with a 400 once it has sent the answers that are still owed. Write then puts ours in its place.
func (c *conn) refuse(status int) {
	c.status, c.next, c.held, c.ready = status, nextNothing, nil, []byte(nonsense)
}

// hold waits for more.
func (c *conn) hold() error {
	if cap(c.held)-len(c.held) < 512 {
		c.held = append(make([]byte, 0, 2*len(c.held)+2048), c.held...)
	}
	c.inARow = 0
	n, err := c.Conn.Read(c.held[len(c.held):cap(c.held)])
	c.held = c.held[:len(c.held)+n]
	if n > 0 {
		return nil // An error comes again with the next call.
	}
	return err
}

func (c *conn) take(n int) []byte {
	// The limit keeps whoever appends to the first part out of the second.
	taken := c.held[:n:n]
	c.held, c.seen = c.held[n:], 0
	if len(c.held) == 0 {
		c.held = nil
	}
	return taken
}

// endOfHead finds the end of the empty line behind the headers, and is 0 as long as there is none. seen is where the last whole line ended, to go on from there.
// Lines have to end as the standard says. Who accepts a single line feed can be told something else than the program in front.
func endOfHead(b []byte, from int) (end, seen int, ok bool) {
	for {
		i := bytes.IndexByte(b[from:], '\n')
		if i < 0 {
			return 0, from, true
		}
		if i == 0 || b[from+i-1] != '\r' {
			return 0, from, false
		}
		from += i + 1
		if i == 1 {
			return from, from, true
		}
	}
}

// frame says what comes behind a head.
type frame struct {
	length   int64
	inPieces bool
	isHidden bool // the address has to be hidden from net/http
}

// readFrame refuses every head that two programs could read differently. Everything else that is wrong with it is left to net/http.
func readFrame(head []byte) (f frame, ok bool) {
	line, rest, _ := bytes.Cut(head, []byte("\r\n"))
	address, isNew := bytes.CutSuffix(line, []byte(" HTTP/1.1"))
	if !isNew {
		if address, ok = bytes.CutSuffix(line, []byte(" HTTP/1.0")); !ok {
			return f, false
		}
	}
	f.isHidden = mustBeHidden(address)
	hasLength := false
	for {
		line, rest, _ = bytes.Cut(rest, []byte("\r\n"))
		if len(line) == 0 {
			break
		}
		if line[0] == ' ' || line[0] == '\t' {
			return f, false // the second line of a header
		}
		colon := bytes.IndexByte(line, ':')
		switch {
		case colon == len("Content-Length") && strings.EqualFold(string(line[:colon]), "Content-Length"):
			if f.length, ok = readLength(line[colon+1:]); !ok || hasLength {
				return f, false
			}
			hasLength = true
		case colon == len("Transfer-Encoding") && strings.EqualFold(string(line[:colon]), "Transfer-Encoding"):
			// In HTTP/1.0, net/http passes over it and reads the content as the next request.
			if f.inPieces || !isNew || !strings.EqualFold(string(bytes.Trim(line[colon+1:], " \t")), "chunked") {
				return f, false
			}
			f.inPieces = true
		}
	}
	// With both, the content ends at two places. That is how a request is smuggled past a program in front.
	return f, !(hasLength && f.inPieces)
}

func readLength(typed []byte) (int64, bool) {
	typed = bytes.Trim(typed, " \t")
	for _, c := range typed {
		if c < '0' || c > '9' {
			return 0, false
		}
	}
	n, err := strconv.ParseInt(string(typed), 10, 64)
	return n, err == nil
}

// hidden begins an address that net/http would refuse. In it, every % is written as %25.
const hidden = "/hidden-percent/"

// mustBeHidden finds a % that does not begin an escaped byte, or that stands in the name of a computer (http://a%41/health). net/http would refuse both. An address that looks like a hidden one is hidden as well, so that seenAddress gives back each as it was.
func mustBeHidden(address []byte) bool {
	isHex := func(at int) bool {
		return at < len(address) && ('0' <= address[at] && address[at] <= '9' || 'a' <= address[at]|0x20 && address[at]|0x20 <= 'f')
	}
	for at := bytes.IndexByte(address, '%'); at >= 0; {
		if !isHex(at+1) || !isHex(at+2) {
			return true
		}
		step := bytes.IndexByte(address[at+1:], '%')
		if step < 0 {
			break
		}
		at += 1 + step
	}
	_, target, _ := bytes.Cut(address, []byte(" "))
	return bytes.HasPrefix(target, []byte(hidden)) || !bytes.HasPrefix(target, []byte("/")) && bytes.Contains(target, []byte("%"))
}

func hidePercent(head []byte) []byte {
	line, rest, _ := bytes.Cut(head, []byte("\r\n"))
	method, address, _ := bytes.Cut(line, []byte(" "))
	changed := append(make([]byte, 0, len(head)+2*bytes.Count(address, []byte("%"))+len(hidden)+1), method...)
	changed = append(append(changed, ' '), hidden...)
	changed = append(changed, bytes.ReplaceAll(address, []byte("%"), []byte("%25"))...)
	return append(append(changed, "\r\n"...), rest...)
}

// seenAddress is the address as the visitor wrote it.
func seenAddress(requestURI string) string {
	if address, ok := strings.CutPrefix(requestURI, hidden); ok {
		return strings.ReplaceAll(address, "%25", "%")
	}
	return requestURI
}

// atStatus is where the status stands in the first line of an answer.
const atStatus = len("HTTP/1.1 ")

// behindRefusal stands behind the first line of everything that net/http writes without our code. Our own answers never have it: they are always JSON.
var behindRefusal = []byte("Content-Type: text/plain; charset=utf-8\r\nConnection: close\r\n\r\n")

// refusalIn says whether net/http writes this by itself, and the status that we have for it.
func refusalIn(b []byte) (status int, ok bool) {
	if len(b) <= atStatus || b[atStatus] != '4' && b[atStatus] != '5' {
		return 0, false
	}
	line, rest, _ := bytes.Cut(b, []byte("\r\n"))
	if !bytes.HasPrefix(rest, behindRefusal) {
		return 0, false
	}
	if bytes.HasPrefix(line[atStatus:], []byte("431")) {
		return http.StatusRequestHeaderFieldsTooLarge, true
	}
	return http.StatusBadRequest, true
}

// isExpectationFailed finds the one answer without content that net/http sends by itself, to an unknown "Expect". It closes right behind it. None of ours has this status.
func isExpectationFailed(b []byte) bool {
	return len(b) > atStatus+3 && string(b[atStatus:atStatus+3]) == "417"
}

func (c *conn) Write(b []byte) (int, error) {
	status, ok := refusalIn(b)
	if !ok {
		n, err := c.Conn.Write(b)
		if err == nil && isExpectationFailed(b) {
			err = c.end()
		}
		return n, err
	}
	if c.status != 0 {
		status = c.status
	}
	if err := c.sendRefusal(status); err != nil {
		return 0, err
	}
	return len(b), nil
}

func (c *conn) sendRefusal(status int) error {
	a := api.Failure(status)
	a.Header.Set("Connection", "close")
	a.Header.Set("Content-Length", strconv.Itoa(len(a.Body)))
	var b bytes.Buffer
	b.WriteString("HTTP/1.1 " + strconv.Itoa(status) + " " + http.StatusText(status) + "\r\n")
	if err := a.Header.Write(&b); err != nil {
		return err
	}
	b.WriteString("\r\n")
	b.Write(a.Body)
	if _, err := c.Conn.Write(b.Bytes()); err != nil {
		return err
	}
	return c.end()
}

// end says goodbye: the visitor learns that nothing more comes, and has a moment to read the last answer and to leave. Most do it at once.
// Closing while they still send would throw away every answer that they have not read yet.
// It is called where a connection ends although more may be on its way, once all answers are sent. Not in Close, which net/http also calls for other connections while it holds a lock.
func (c *conn) end() error {
	if err := c.CloseWrite(); err != nil {
		return err
	}
	if err := c.Conn.SetReadDeadline(time.Now().Add(lingerTime)); err != nil {
		return err
	}
	// As much as they can send in that time. It is not kept.
	_, err := io.Copy(io.Discard, c.Conn)
	if late := net.Error(nil); errors.As(err, &late) && late.Timeout() {
		return nil
	}
	return err
}

// CloseWrite tells the visitor that nothing more comes. net/http looks for it.
func (c *conn) CloseWrite() error {
	if line, ok := c.Conn.(interface{ CloseWrite() error }); ok {
		return line.CloseWrite()
	}
	return nil
}

// SetReadDeadline is called by net/http, also while another goroutine reads.
func (c *conn) SetReadDeadline(t time.Time) error {
	c.lock.Lock()
	defer c.lock.Unlock()
	c.limit = t
	return c.setLimit()
}

// endHeadAt sets a limit of our own for a head that has begun. net/http has one only for the first request of a connection: for all others its time begins with a whole head.
func (c *conn) endHeadAt(t time.Time) error {
	c.lock.Lock()
	defer c.lock.Unlock()
	if c.headEnds.Equal(t) {
		return nil
	}
	c.headEnds = t
	return c.setLimit()
}

func (c *conn) setLimit() error {
	t := c.limit
	if !c.headEnds.IsZero() && (t.IsZero() || t.After(c.headEnds)) {
		t = c.headEnds
	}
	return c.Conn.SetReadDeadline(t)
}

func (c *conn) isLimited() bool {
	c.lock.Lock()
	defer c.lock.Unlock()
	return !c.headEnds.IsZero()
}

// isInterrupted says whether net/http has ended a read of its own, which it does with a limit in 1970.
func (c *conn) isInterrupted() bool {
	c.lock.Lock()
	defer c.lock.Unlock()
	return !c.limit.IsZero() && c.limit.Year() <= 1970
}
