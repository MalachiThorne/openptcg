package server

import (
	"bufio"
	"bytes"
	"context"
	"errors"
	"fmt"
	"go/ast"
	"go/parser"
	"go/printer"
	"go/token"
	"io"
	"log/slog"
	"math/rand/v2"
	"net"
	"net/http"
	"net/url"
	"os/exec"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"sync"
	"testing"
	"testing/synctest"
	"time"

	"github.com/malachithorne/openptcg/internal/answers"
	"github.com/malachithorne/openptcg/internal/api"
	"github.com/malachithorne/openptcg/internal/config"
)

// recorder keeps what net/http writes on a connection, each call for itself.
type recorder struct {
	net.Conn
	lock   sync.Mutex
	writes []string
}

func (r *recorder) Write(b []byte) (int, error) {
	r.lock.Lock()
	defer r.lock.Unlock()
	r.writes = append(r.writes, string(b))
	return r.Conn.Write(b)
}

// one lets a single connection in.
type one struct {
	pipes
	recorder *recorder
}

func (o one) Accept() (net.Conn, error) {
	c, err := o.pipes.Accept()
	o.recorder.Conn = c
	return o.recorder, err
}

// Everything rests on this: what net/http writes without our code has one form. If this fails after a new Go version, look at refusalIn.
func TestEveryRefusalThatGoWrites(t *testing.T) {
	t.Parallel()
	get := "GET / HTTP/1.1\r\nHost: x\r\n"
	for request, line := range map[string]string{
		get + "X: " + strings.Repeat("a", 9000) + "\r\n\r\n":   "431 Request Header Fields Too Large",
		get + "Transfer-Encoding: gzip\r\n\r\n":                "501 Not Implemented",
		"GET / HTTP/2.0\r\nHost: x\r\n\r\n":                    "505 HTTP Version Not Supported: unsupported protocol version",
		"GET / HTTP/1.1\r\n\r\n":                               "400 Bad Request: missing required Host header",
		"GET / HTTP/1.1\r\nHost: a/b c\r\n\r\n":                "400 Bad Request: malformed Host header",
		get + "X: a\x01\r\n\r\n":                               "400 Bad Request",
		"hello\r\n\r\n":                                        "400 Bad Request",
		get + "Host: y\r\n\r\n":                                "400 Bad Request",
		"GET /% HTTP/1.1\r\nHost: x\r\n\r\n":                   "400 Bad Request",
		get + "Content-Length: 1\r\nContent-Length: 2\r\n\r\n": "400 Bad Request",
	} {
		synctest.Test(t, func(t *testing.T) {
			door := one{pipes{make(chan net.Conn), make(chan struct{})}, &recorder{}}
			web := &http.Server{MaxHeaderBytes: 1, ErrorLog: slog.NewLogLogger(slog.DiscardHandler, slog.LevelWarn), Handler: http.HandlerFunc(func(http.ResponseWriter, *http.Request) {
				t.Errorf("%.60q came through", request)
			})}
			ended := make(chan error, 1)
			go func() { ended <- web.Serve(door) }()
			visitor, ours := net.Pipe()
			door.visitors <- ours
			go func() {
				if _, err := io.WriteString(visitor, request); err != nil && !errors.Is(err, io.ErrClosedPipe) {
					t.Error(err)
				}
			}()
			if _, err := io.ReadAll(visitor); err != nil {
				t.Error(err)
			}
			if err := web.Close(); err != nil {
				t.Error(err)
			}
			<-ended
			want := "HTTP/1.1 " + line + "\r\n"
			if got := door.recorder.writes; len(got) != 1 || !strings.HasPrefix(got[0], want) {
				t.Errorf("%.60q: net/http wrote %q and not one text that begins with %q", request, got, want)
			} else if status, ok := refusalIn([]byte(got[0])); !ok || status != 400 && status != 431 || (status == 431) != strings.HasPrefix(line, "431") {
				t.Errorf("the layer does not know %q: %d %v", got[0], status, ok)
			}
		})
	}
}

// The same from the other side: every place in the source of net/http that writes to a connection past the answer of a handler.
// The test above cannot send what it does not know of. This one sees a place that is new in a newer Go.
func TestPlacesWhereGoWritesByItself(t *testing.T) {
	t.Parallel()
	root, err := exec.Command("go", "env", "GOROOT").Output()
	if err != nil {
		t.Skipf("no go command to ask for its source: %v", err)
	}
	files := token.NewFileSet()
	tree, err := parser.ParseFile(files, filepath.Join(strings.TrimSpace(string(root)), "src", "net", "http", "server.go"), nil, 0)
	if err != nil {
		t.Fatal(err)
	}
	text := func(n ast.Node) string {
		var b bytes.Buffer
		if err := printer.Fprint(&b, files, n); err != nil {
			t.Fatal(err)
		}
		return b.String()
	}
	var got []string
	ast.Inspect(tree, func(n ast.Node) bool {
		call, ok := n.(*ast.CallExpr)
		if !ok {
			return true
		}
		whole := text(call)
		name := text(call.Fun)
		isLine := func(e ast.Expr) bool { s := text(e); return strings.HasSuffix(s, "rwc") || s == "re.Conn" }
		if strings.HasSuffix(name, "rwc.Write") || slices.Contains([]string{"fmt.Fprintf", "fmt.Fprint", "fmt.Fprintln", "io.WriteString", "io.Copy"}, name) && isLine(call.Args[0]) {
			got = append(got, whole)
		}
		return true
	})
	want := []string{
		`io.WriteString(re.Conn, "HTTP/1.0 400 Bad Request\r\n\r\nClient sent an HTTP request to an HTTPS server.\n")`, // only with TLS, which is not ours to do
		`fmt.Fprintf(c.rwc, "HTTP/1.1 "+publicErr+errorHeaders+publicErr)`,
		`fmt.Fprintf(c.rwc, "HTTP/1.1 %d %s%sUnsupported transfer encoding", code, StatusText(code), errorHeaders)`,
		`fmt.Fprintf(c.rwc, "HTTP/1.1 %d %s: %s%s%d %s: %s", v.code, StatusText(v.code), v.text, errorHeaders, v.code, StatusText(v.code), v.text)`,
		`fmt.Fprintf(c.rwc, "HTTP/1.1 "+publicErr+errorHeaders+publicErr)`,
		`w.c.rwc.Write(p)`, // the answers of handlers
	}
	if !slices.Equal(got, want) {
		t.Errorf("net/http writes by itself at other places than before:\n%s", strings.Join(got, "\n"))
	}
}

// ourForm reads an answer and says whether a web page could read it.
func ourForm(t *testing.T, in *bufio.Reader) string {
	t.Helper()
	w, err := http.ReadResponse(in, nil)
	if err != nil {
		return err.Error()
	}
	body, err := io.ReadAll(w.Body)
	if err != nil {
		t.Error(err)
	}
	if w.StatusCode >= 400 && (w.Header.Get("Content-Type") != "application/json; charset=utf-8" || w.Header.Get("Access-Control-Allow-Origin") != "*" || w.Header.Get("Cache-Control") != "no-store" || !strings.Contains(string(body), fmt.Sprintf(`"code":%d`, w.StatusCode)) || w.ContentLength != int64(len(body))) {
		t.Errorf("not our form: %d %v %s", w.StatusCode, w.Header, body)
	}
	if w.StatusCode >= 400 {
		return fmt.Sprint(w.StatusCode, " close=", w.Close)
	}
	return string(body)
}

// echo says what the API was asked.
var echo = answerer(func(_ context.Context, _ api.Cards, q api.Question) answers.Answer {
	return content(200, "no-store", fmt.Sprintf("%s %q", q.Method, q.Path))
})

func TestRefusedRequests(t *testing.T) {
	t.Parallel()
	address, _, _ := start(t, echo)
	line, host := "GET /a HTTP/1.1\r\n", "Host: x\r\n"
	good, refused := `GET ["a"]`, "400 close=true"
	for request, want := range map[string][]string{
		line + host + "\r\n":                                              {good},
		"GET /a HTTP/1.0\r\n\r\n":                                         {good},
		"\r\n\r\n" + line + host + "\r\n":                                 {good},
		"\n" + line + host + "\r\n":                                       {good},
		line + host + "Transfer-Encodings: x\r\n\r\n":                     {good},
		line + host + "content-length:\t0 \r\n\r\n":                       {good},
		line + "\r\n":                                                     {refused},
		"hello\r\n\r\n":                                                   {refused},
		"GET /a\r\n\r\n":                                                  {refused},
		"GET /a b HTTP/1.1\r\n" + host + "\r\n":                           {refused},
		"GET /a% b HTTP/1.1\r\n" + host + "\r\n":                          {refused},
		"GET /a HTTP/1.2\r\n" + host + "\r\n":                             {refused},
		"GET /a HTTP/2.0\r\n" + host + "\r\n":                             {refused},
		"PRI * HTTP/2.0\r\n\r\nSM\r\n\r\n":                                {refused},
		"GET /a HTTP/1.1\n" + host + "\n":                                 {refused},
		line + "Host: x\n\r\n":                                            {refused},
		line + host + "a b: c\r\n\r\n":                                    {refused},
		line + host + ": c\r\n\r\n":                                       {refused},
		line + host + "X: 1\r\n 2\r\n\r\n":                                {refused},
		line + host + "X: 1\r\n\t2\r\n\r\n":                               {refused},
		line + host + "X: a\x00b\r\n\r\n":                                 {refused},
		line + host + "X: a\rContent-Length: 5\r\n\r\n":                   {refused},
		line + host + host + "\r\n":                                       {refused},
		line + "Host: a/b c\r\n\r\n":                                      {refused},
		line + host + "Content-Length: x\r\n\r\n":                         {refused},
		line + host + "Content-Length:\r\n\r\n":                           {refused},
		line + host + "Content-Length: +3\r\n\r\nabc":                     {refused},
		line + host + "Content-Length : 3\r\n\r\nabc":                     {refused},
		line + host + "Content-Length: 3, 3\r\n\r\nabc":                   {refused},
		line + host + "Content-Length: 99999999999999999999\r\n\r\n":      {refused},
		line + host + "Content-Length: 3\r\nContent-Length: 3\r\n\r\nabc": {refused},
		line + host + "Content-Length: 3\r\nTransfer-Encoding: chunked\r\n\r\n0\r\n\r\n": {refused},
		line + host + "transfer-encoding: Chunked\r\ncontent-length: 0\r\n\r\n0\r\n\r\n": {refused},
		line + host + "Transfer-Encoding: gzip, chunked\r\n\r\n0\r\n\r\n":                {refused},
		line + host + "Transfer-Encoding: chunked\r\nTransfer-Encoding: chunked\r\n\r\n": {refused},
		line: {refused}, // and then the visitor hangs up
		"GET /a HTTP/1.0\r\nTransfer-Encoding: chunked\r\n\r\n0\r\n\r\n":        {refused},
		line + host + "X: " + strings.Repeat("a", 15_000) + "\r\n\r\n":          {good},
		line + host + strings.Repeat("X:\r\n", 3000) + "\r\n":                   {good},
		line + host + "X: " + strings.Repeat("a", 17_000) + "\r\n\r\n":          {"431 close=true"},
		line + host + "X: " + strings.Repeat("a", 400_000) + "\r\n\r\n":         {"431 close=true"},
		"GET /" + strings.Repeat("%", 15_000) + " HTTP/1.1\r\n" + host + "\r\n": {"400 close=false"},
		// The answers that are owed come first, and nothing behind a refusal is read.
		line + host + "\r\n" + line + host + "\r\nhello\r\n\r\n" + line + host + "\r\n": {good, good, refused},
		line + host + "\r\nGET /" + strings.Repeat("x", 20_000):                         {good, "431 close=true"},
		// A piece whose size is not clear: nobody knows where the next request begins. The answer comes first, and then the refusal, as today.
		line + host + "Transfer-Encoding: chunked\r\n\r\n" + strings.Repeat("0", 21) + "1\r\na\r\n0\r\n\r\n": {good, refused},
		line + host + "Transfer-Encoding: chunked\r\n\r\n1;a\rb\r\na\r\n0\r\n\r\n":                           {good, refused},
		line + host + "Transfer-Encoding: chunked\r\n\r\n+1\r\na\r\n0\r\n\r\n" + line + host + "\r\n":        {good, refused},
		line + host + "Transfer-Encoding: chunked\r\n\r\n1\na\r\n0\r\n\r\n" + line + host + "\r\n":           {good, refused},
		line + host + "Transfer-Encoding: chunked\r\n\r\n1\r\nab0\r\n\r\n" + line + host + "\r\n":            {good, refused},
		line + host + "Transfer-Encoding: chunked\r\n\r\n0\r\nX: y\r\n\r\n" + line + host + "\r\n":           {good, good},
	} {
		c, err := net.Dial("tcp", address)
		if err != nil {
			t.Fatal(err)
		}
		began := time.Now()
		sent := make(chan struct{})
		go func() {
			defer close(sent)
			if _, err := io.WriteString(c, request); err != nil {
				return // The server has refused the rest.
			}
			if err := c.(*net.TCPConn).CloseWrite(); err != nil && !errors.Is(err, net.ErrClosed) {
				return
			}
		}()
		in := bufio.NewReader(c)
		for _, want := range want {
			if got := ourForm(t, in); got != want {
				t.Errorf("%.90q: %.90s, not %.90s", request, got, want)
			}
		}
		if rest, err := io.ReadAll(in); len(rest) > 0 {
			t.Errorf("%.90q: and then %.90q %v", request, rest, err)
		}
		if took := time.Since(began); took > 20*time.Second {
			t.Errorf("%.90q took %v", request, took)
		}
		if err := c.Close(); err != nil {
			t.Error(err)
		}
		<-sent
	}
}

// A system throws away what a visitor has not read yet when a connection closes while they still send. So each way of ending one has to wait for them.
func TestAnswersArriveBeforeTheEnd(t *testing.T) {
	t.Parallel()
	address, _, _ := start(t, echo)
	post, next := "POST /a HTTP/1.1\r\nHost: x\r\n", "GET /b HTTP/1.1\r\nHost: x\r\n\r\n"
	pieces, a, b, refused := post+"Transfer-Encoding: chunked\r\n\r\n", `POST ["a"]`, `GET ["b"]`, "400 close=true"
	length := func(n int) string {
		return post + fmt.Sprintf("Content-Length: %d\r\n\r\n", n) + strings.Repeat("a", n)
	}
	large := strings.Repeat("a", 2_000_000)
	for name, c := range map[string]struct {
		sent string
		want []string
	}{
		"a 400 and 2 MB":                   {post + "Content-Length: 3\r\nTransfer-Encoding: chunked\r\n\r\n" + large, []string{refused}},
		"a 431 and 2 MB":                   {"GET /" + large, []string{"431 close=true"}},
		"a size that is not clear":         {pieces + "3 \r\nabc\r\n0\r\n\r\n" + large, []string{a, refused}},
		"a piece that is too long":         {pieces + "3\r\nabcd\r\n0\r\n\r\n" + large, []string{a, refused}},
		"more requests than are answered":  {strings.Repeat(next, 20) + strings.Repeat(next, 3000), slices.Repeat([]string{b}, mostInARow)},
		"headers behind the content":       {pieces + "1\r\na\r\n0\r\nX: y\r\nZ: z\r\n\r\n" + next, []string{a, b}},
		"too many headers behind it":       {pieces + "0\r\n" + strings.Repeat("X: y\r\n", 3000) + "\r\n" + large, []string{a, refused}},
		"content that is just too long":    {length(mostContent+1000) + next + large, []string{a}},
		"content that is far too long":     {length(2_000_000) + next, []string{a}},
		"content one byte too long":        {length(mostContent+1) + next, []string{a, b}},
		"content that is almost too long":  {length(mostContent) + next, []string{a, b}},
		"an expectation that is not known": {post + "Expect: wonders\r\nContent-Length: 2000000\r\n\r\n" + large, []string{"417"}},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			for range 10 {
				c0, err := net.Dial("tcp", address)
				if err != nil {
					t.Fatal(err)
				}
				// Everything is sent before anything is read, as by a simple program.
				if _, err := io.WriteString(c0, c.sent); err != nil {
					t.Errorf("the server did not wait: %v", err)
				}
				in := bufio.NewReader(c0)
				for i, want := range c.want {
					if want == "417" {
						if w, err := http.ReadResponse(in, nil); err != nil || w.StatusCode != 417 {
							t.Errorf("%v %v", w, err)
						}
						continue
					}
					if got := ourForm(t, in); got != want {
						t.Errorf("answer %d: %s, not %s", i+1, got, want)
						break
					}
				}
				if last := len(c.want) - 1; last != 1 || c.want[last] != b { // Otherwise the connection stays.
					began := time.Now()
					if rest, err := io.ReadAll(in); len(rest) > 0 || err != nil {
						t.Errorf("and then %.60q %v", rest, err)
					}
					// The server says that it has ended, and does not leave the visitor waiting until it closes.
					if took := time.Since(began); took >= lingerTime*9/10 {
						t.Errorf("the end came after %v", took)
					}
				}
				if err := c0.Close(); err != nil {
					t.Error(err)
				}
			}
		})
	}
}

func TestALonePercentReachesTheAPI(t *testing.T) {
	t.Parallel()
	address, _, _ := start(t, echo)
	c, err := net.Dial("tcp", address)
	if err != nil {
		t.Fatal(err)
	}
	in := bufio.NewReader(c)
	// All on one connection: none of them is a reason to end it.
	for _, asked := range [][2]string{
		{"GET /v2/cards/100%", "400 close=false"},
		{"OPTIONS /100%", "OPTIONS []"},
		{"POST /100%zz", "POST []"},
		{"GET /health#%", `GET ["health"]`},
		{"GET /a?q=%", `GET ["a"]`},
		{"GET /a%2Fb%2", "400 close=false"},
		{"GET http://x/a%", "400 close=false"},
		{"GET http://x/a?%", `GET ["a"]`},
		{"GET http://a%41/b", `GET ["b"]`},
		{"GET /hidden-percent/a", `GET ["hidden-percent" "a"]`},
		{"GET /hidden-percent/%2525", `GET ["hidden-percent" "%25"]`},
		{"GET /hidden-percent/a?%", `GET ["hidden-percent" "a"]`},
	} {
		if _, err := fmt.Fprintf(c, "%s HTTP/1.1\r\nHost: x\r\n\r\n", asked[0]); err != nil {
			t.Fatal(err)
		}
		if got := ourForm(t, in); got != asked[1] {
			t.Errorf("%s: %s, not %s", asked[0], got, asked[1])
		}
	}
	if err := c.Close(); err != nil {
		t.Error(err)
	}
}

// Whatever is hidden comes back as it was, and net/http accepts it.
func TestHiddenAddresses(t *testing.T) {
	t.Parallel()
	chance := rand.New(rand.NewPCG(1, 2))
	parts := []string{"%", "%2", "%25", "%zz", "%41", "/", "a", "0", "?", "#", "&", "=", ":", "//", "..", hidden, "é", "http://x/"}
	some := 0
	for range 100_000 {
		address := ""
		for range chance.IntN(7) + 1 {
			address += parts[chance.IntN(len(parts))]
		}
		if !mustBeHidden([]byte("GET " + address)) {
			if strings.HasPrefix(address, hidden) {
				t.Fatalf("%s is taken for a hidden one", address)
			}
			continue
		}
		some++
		head := string(hidePercent([]byte("GET " + address + " HTTP/1.1\r\nA: %\r\n\r\n")))
		sent, ok := strings.CutSuffix(head, " HTTP/1.1\r\nA: %\r\n\r\n")
		sent, isGet := strings.CutPrefix(sent, "GET ")
		if got := seenAddress(sent); !ok || !isGet || got != address {
			t.Fatalf("%s became %s", address, got)
		}
		if _, err := url.ParseRequestURI(sent); err != nil {
			t.Fatal(err)
		}
	}
	if some < 50_000 {
		t.Errorf("only %d hidden", some)
	}
}

// cut gives a connection away in pieces of any size, so that a head ends anywhere.
type cut struct {
	net.Conn
	chance *rand.Rand
}

func (c cut) Read(p []byte) (int, error) { return c.Conn.Read(p[:min(len(p), 1+c.chance.IntN(60))]) }

// However the bytes arrive, the same requests are read from them. A mistake here would answer something that nobody asked.
func TestRequestsInAnyPieces(t *testing.T) {
	t.Parallel()
	kinds := []func(i int) (sent, want string){
		func(i int) (string, string) {
			return fmt.Sprintf("GET /g%d HTTP/1.1\r\nHost: x\r\n\r\n", i), fmt.Sprintf("GET [\"g%d\"]", i)
		},
		func(i int) (string, string) {
			return fmt.Sprintf("\r\nGET /p%d%% HTTP/1.1\r\nHost: x\r\n\r\n", i), "400 close=false"
		},
		func(i int) (string, string) {
			inside := "GET /wrong HTTP/1.1\r\nHost: x\r\n\r\n"
			return fmt.Sprintf("POST /l%d HTTP/1.1\r\nHost: x\r\nContent-Length: %d\r\n\r\n%s", i, len(inside), inside), fmt.Sprintf("POST [\"l%d\"]", i)
		},
		func(i int) (string, string) {
			inside := "GET /wrong HTTP/1.1\r\nHost: x\r\n\r\n"
			return fmt.Sprintf("POST /c%d HTTP/1.1\r\nHost: x\r\nTransfer-Encoding: chunked\r\n\r\n%x;a=b\r\n%s\r\n1\r\n0\r\n0\r\n\r\n", i, len(inside), inside), fmt.Sprintf("POST [\"c%d\"]", i)
		},
	}
	s := New(Parts{Live: NewLive(api.Cards{}, 1<<20), MaxSearch: config.NoLimit, Log: slog.New(slog.DiscardHandler), API: echo})
	for seed := range uint64(100) {
		synctest.Test(t, func(t *testing.T) {
			chance := rand.New(rand.NewPCG(seed, 0))
			var all strings.Builder
			var wanted []string
			for i := range mostInARow {
				sent, want := kinds[chance.IntN(len(kinds))](i)
				all.WriteString(sent)
				wanted = append(wanted, want)
			}
			ctx, stop := context.WithCancel(t.Context())
			door, ended := pipes{make(chan net.Conn), make(chan struct{})}, make(chan error, 1)
			go func() { ended <- s.Serve(ctx, door) }()
			visitor, ours := net.Pipe()
			door.visitors <- cut{ours, chance}
			go func() {
				if _, err := io.WriteString(visitor, all.String()); err != nil {
					return // Then an answer is missing, too.
				}
			}()
			in := bufio.NewReader(visitor)
			for _, want := range wanted {
				if got := ourForm(t, in); got != want {
					t.Errorf("seed %d: %s, not %s", seed, got, want)
					break
				}
			}
			stop()
			if err := <-ended; err != nil {
				t.Error(err)
			}
			if err := visitor.Close(); err != nil {
				t.Error(err)
			}
		})
	}
}

// sent gives a text away in pieces, and then ends.
type sent struct {
	net.Conn
	text   *strings.Reader
	chance *rand.Rand
}

func (s sent) Read(p []byte) (int, error)      { return s.text.Read(p[:min(len(p), 1+s.chance.IntN(60))]) }
func (s sent) SetReadDeadline(time.Time) error { return nil }

// net/http also reads in a goroutine of its own, where a panic would end the whole server. So nothing that arrives may cause one, or an endless loop.
// For more than these: go test -run xxx -fuzz Layer ./internal/server
func FuzzLayer(f *testing.F) {
	for _, text := range []string{
		"", "\r\n", "\n", "\r", "GET /% HTTP/1.1\r\nHost: x\r\n\r\n", "POST / HTTP/1.1\r\nContent-Length: 2\r\n\r\n{}GET / HTTP/1.0\r\n\r\n",
		"POST / HTTP/1.1\r\nTransfer-Encoding: chunked\r\n\r\n2;a\r\n{}\r\n0\r\n\r\nhello\r\n\r\n", "POST / HTTP/1.1\r\nTransfer-Encoding: chunked\r\n\r\nffffffffffffffff\r\n", " HTTP/1.1\r\n:\r\n\r\n",
		"GET / HTTP/1.1\r\nContent-Length: 9223372036854775807\r\n\r\na",
	} {
		f.Add(text, uint64(1))
	}
	f.Fuzz(func(t *testing.T, text string, seed uint64) {
		chance := rand.New(rand.NewPCG(seed, 0))
		c := &conn{Conn: sent{text: strings.NewReader(text), chance: chance}}
		most := 3*len(text) + len(nonsense) + len(hidden)*(strings.Count(text, "%")+1)
		for got, calls := 0, 0; ; calls++ {
			n, err := c.Read(make([]byte, 1+chance.IntN(50)))
			if got += n; got > most || calls > most+10 {
				t.Fatalf("%d bytes became more than %d, after %d calls", len(text), got, calls)
			}
			if err != nil {
				return
			}
			if n == 0 {
				t.Fatal("nothing, and no reason")
			}
		}
	})
}

// Many requests that arrive in one read end the connection, as today. Longer ones need several reads, and then all are answered, where the TypeScript server answers none.
// That is no danger: one is answered after the other, so they cost the visitor as much as they cost us.
func TestManyRequestsAtOnce(t *testing.T) {
	t.Parallel()
	address, _, _ := start(t, echo)
	for header, answered := range map[string]int{"": mostInARow, "X: " + strings.Repeat("a", 370) + "\r\n": 600} {
		c, err := net.Dial("tcp", address)
		if err != nil {
			t.Fatal(err)
		}
		failed := make(chan error, 1)
		go func() {
			_, err := io.WriteString(c, strings.Repeat("GET /a HTTP/1.1\r\nHost: x\r\n"+header+"\r\n", 600))
			failed <- err
		}()
		in := bufio.NewReader(c)
		for i := range answered {
			if got := ourForm(t, in); got != `GET ["a"]` {
				t.Fatalf("request %d: %s", i+1, got)
			}
		}
		if err := <-failed; err != nil {
			t.Error(err)
		}
		if answered < 600 {
			if rest, err := io.ReadAll(in); len(rest) > 0 || err != nil {
				t.Errorf("and then %.90q %v", rest, err)
			}
		} else if _, err := io.WriteString(c, "GET /a HTTP/1.1\r\nHost: x\r\n\r\n"); err != nil || ourForm(t, in) != `GET ["a"]` {
			t.Errorf("the connection did not stay: %v", err)
		}
		if err := c.Close(); err != nil {
			t.Error(err)
		}
	}
}

// The times of decision 4, for a connection that asks nothing, and for heads that do not end.
func TestTimesOfAConnection(t *testing.T) {
	t.Parallel()
	whole := "GET /a HTTP/1.1\r\nHost: x\r\n\r\n"
	for name, c := range map[string]struct {
		sent  []string // with 50 seconds in between
		want  []string
		after time.Duration
	}{
		"nothing at all":                    {nil, nil, time.Minute},
		"half a head":                       {[]string{"GET /a HTTP/1.1\r\n"}, []string{"408 close=true"}, time.Minute},
		"a head line by line":               {[]string{"GET /a HTTP/1.1\r\n", "Host: x\r\n"}, []string{"408 close=true"}, time.Minute},
		"a head that ends in time":          {[]string{"GET /a HTTP/1.1\r\n", "Host: x\r\n\r\n"}, []string{`GET ["a"]`}, 50*time.Second + 3*time.Minute},
		"a question and then nothing":       {[]string{whole}, []string{`GET ["a"]`}, 3 * time.Minute},
		"a question and then half a head":   {[]string{whole, "GET /b"}, []string{`GET ["a"]`, "408 close=true"}, 50*time.Second + time.Minute},
		"a question with half of the next":  {[]string{whole + "GET /b"}, []string{`GET ["a"]`, "408 close=true"}, time.Minute},
		"a question with half, and an end":  {[]string{whole + "GET /b", " HTTP/1.1\r\nHost: x\r\n\r\n"}, []string{`GET ["a"]`, `GET ["b"]`}, 50*time.Second + 3*time.Minute},
		"empty lines do not begin anything": {[]string{whole, "\r\n"}, []string{`GET ["a"]`}, 3 * time.Minute},
	} {
		t.Run(name, func(t *testing.T) {
			synctest.Test(t, func(t *testing.T) {
				s := New(Parts{Live: NewLive(api.Cards{}, 1<<20), MaxSearch: config.NoLimit, Log: slog.New(slog.DiscardHandler), API: echo})
				ctx, stop := context.WithCancel(t.Context())
				door, ended := pipes{make(chan net.Conn), make(chan struct{})}, make(chan error, 1)
				go func() { ended <- s.Serve(ctx, door) }()
				visitor, ours := net.Pipe()
				door.visitors <- ours
				began := time.Now()
				go func() {
					for i, text := range c.sent {
						if i > 0 {
							time.Sleep(50 * time.Second)
						}
						if _, err := io.WriteString(visitor, text); err != nil {
							t.Error(err)
						}
					}
				}()
				in, got := bufio.NewReader(visitor), []string(nil)
				for range c.want {
					got = append(got, ourForm(t, in))
				}
				if !slices.Equal(got, c.want) {
					t.Errorf("%q, not %q", got, c.want)
				}
				if _, err := in.ReadByte(); !errors.Is(err, io.EOF) {
					t.Errorf("the connection should have ended: %v", err)
				}
				if took := time.Since(began); took < c.after || took > c.after+2*lingerTime {
					t.Errorf("it ended after %v, not %v", took, c.after)
				}
				stop()
				if err := <-ended; err != nil {
					t.Error(err)
				}
				if err := visitor.Close(); err != nil {
					t.Error(err)
				}
			})
		})
	}
}

// repeated is a connection without a network: the same question again and again, and nobody who reads the answers.
type repeated struct {
	request []byte
	left    int
	isOver  chan struct{}
	once    sync.Once
}

func (r *repeated) Read(p []byte) (int, error) {
	if len(p) == 1 {
		// net/http looks whether the visitor is still there, until it ends this with a time limit.
		return 0, timeIsOver{}
	}
	if r.left == 0 {
		return 0, io.EOF
	}
	r.left--
	return copy(p, r.request), nil
}
func (r *repeated) Write(b []byte) (int, error)      { return len(b), nil }
func (r *repeated) Close() error                     { r.once.Do(func() { close(r.isOver) }); return nil }
func (r *repeated) LocalAddr() net.Addr              { return &net.TCPAddr{} }
func (r *repeated) RemoteAddr() net.Addr             { return &net.TCPAddr{} }
func (r *repeated) SetDeadline(time.Time) error      { return nil }
func (r *repeated) SetReadDeadline(time.Time) error  { return nil }
func (r *repeated) SetWriteDeadline(time.Time) error { return nil }

type timeIsOver struct{}

func (timeIsOver) Error() string   { return "the time is over" }
func (timeIsOver) Timeout() bool   { return true }
func (timeIsOver) Temporary() bool { return true }

// What the layer costs, with an answer as long as a card and the headers of a browser. What it costs beside a real card, with the network, is in docs/go/benchmarks.md.
func BenchmarkLayer(b *testing.B) {
	card := content(200, "public, max-age=300", `{"data":"`+strings.Repeat("card "+strconv.Itoa(25), 400)+`"}`)
	s := New(Parts{Live: NewLive(api.Cards{}, 1<<20), MaxSearch: config.NoLimit, Log: slog.New(slog.DiscardHandler), API: answerer(func(context.Context, api.Cards, api.Question) answers.Answer { return card })})
	request := []byte("GET /v2/cards/base1-4 HTTP/1.1\r\nHost: api.example\r\nUser-Agent: Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0\r\nAccept: */*\r\nAccept-Language: en-US,en;q=0.5\r\nAccept-Encoding: gzip, deflate, br, zstd\r\nOrigin: https://app.example\r\nReferer: https://app.example/\r\nX-Forwarded-For: 203.0.113.7\r\nX-Forwarded-Proto: https\r\nX-Forwarded-Host: api.example\r\n\r\n")
	for _, name := range []string{"without", "with"} {
		b.Run(name, func(b *testing.B) {
			b.ReportAllocs()
			door := pipes{make(chan net.Conn), make(chan struct{})}
			web, ended := s.web(), make(chan error, 1)
			go func() {
				if name == "with" {
					ended <- web.Serve(listener{door})
				} else {
					ended <- web.Serve(door)
				}
			}()
			visitor := &repeated{request: request, left: b.N, isOver: make(chan struct{})}
			b.ResetTimer()
			door.visitors <- visitor
			<-visitor.isOver
			b.StopTimer()
			if err := web.Close(); err != nil {
				b.Error(err)
			}
			<-ended
		})
	}
}
