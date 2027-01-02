package server

import (
	"bufio"
	"context"
	"errors"
	"io"
	"log/slog"
	"net"
	"net/http"
	"strings"
	"testing"
	"testing/synctest"
	"time"

	"github.com/malachithorne/openptcg/internal/answers"
	"github.com/malachithorne/openptcg/internal/api"
	"github.com/malachithorne/openptcg/internal/config"
)

// pipes lets visitors in without a network, so that the clock of synctest counts for them, too.
type pipes struct {
	visitors chan net.Conn
	closed   chan struct{}
}

func (p pipes) Accept() (net.Conn, error) {
	select {
	case c := <-p.visitors:
		return c, nil
	case <-p.closed:
		return nil, net.ErrClosed
	}
}
func (p pipes) Close() error   { close(p.closed); return nil }
func (p pipes) Addr() net.Addr { return &net.TCPAddr{} }

// Go's web server reads the content that a request announces before it sends the answer. Without a time limit of ours, these visitors would stay forever.
func TestContentThatNeverComes(t *testing.T) {
	t.Parallel()
	length, chunked := "Content-Length: 5\r\n\r\n", "Transfer-Encoding: chunked\r\n\r\n"
	for name, c := range map[string]struct {
		request string
		slowly  string // one byte a second
	}{
		"GET with a length":           {"GET / HTTP/1.1\r\nHost: x\r\n" + length, ""},
		"POST with a length":          {"POST / HTTP/1.1\r\nHost: x\r\n" + length, ""},
		"GET in pieces":               {"GET / HTTP/1.1\r\nHost: x\r\n" + chunked, ""},
		"POST in pieces":              {"POST / HTTP/1.1\r\nHost: x\r\n" + chunked, ""},
		"a piece that breaks off":     {"POST / HTTP/1.1\r\nHost: x\r\n" + chunked + "5\r\nab", ""},
		"one byte a second":           {"POST / HTTP/1.1\r\nHost: x\r\nContent-Length: 500\r\n\r\n", strings.Repeat("a", 500)},
		"one byte a second in pieces": {"GET / HTTP/1.1\r\nHost: x\r\n" + chunked, strings.Repeat("1\r\na\r\n", 100)},
		// What comes late must not be read as the next question.
		"a question as content": {"POST / HTTP/1.1\r\nHost: x\r\nContent-Length: 500\r\n\r\n", "GET /late HTTP/1.1\r\nHost: x\r\n\r\n"},
	} {
		t.Run(name, func(t *testing.T) {
			synctest.Test(t, func(t *testing.T) {
				asked := 0
				s := New(Parts{Live: NewLive(api.Cards{}, 1<<20), MaxSearch: config.NoLimit, Log: slog.New(slog.DiscardHandler), API: answerer(func(context.Context, api.Cards, api.Question) answers.Answer {
					asked++
					return content(200, "no-store", "{}")
				})})
				ctx, stop := context.WithCancel(t.Context())
				door, ended := pipes{make(chan net.Conn), make(chan struct{})}, make(chan error, 1)
				go func() { ended <- s.Serve(ctx, door) }()
				visitor, ours := net.Pipe()
				door.visitors <- ours
				began, sent := time.Now(), make(chan struct{})
				go func() {
					defer close(sent)
					if _, err := io.WriteString(visitor, c.request); err != nil {
						t.Error(err)
					}
					for i := range len(c.slowly) {
						time.Sleep(time.Second)
						if _, err := io.WriteString(visitor, c.slowly[i:i+1]); err != nil {
							return // The server has closed, as it should.
						}
					}
				}()
				in := bufio.NewReader(visitor)
				answer, err := http.ReadResponse(in, nil)
				if err != nil {
					t.Fatal(err)
				}
				if body, err := io.ReadAll(answer.Body); err != nil || string(body) != "{}" || answer.StatusCode != 200 || !answer.Close {
					t.Errorf("%d %q close=%v %v", answer.StatusCode, body, answer.Close, err)
				}
				if took := time.Since(began); took > time.Second {
					t.Errorf("the answer came after %v", took)
				}
				if _, err := in.ReadByte(); !errors.Is(err, io.EOF) {
					t.Errorf("the connection should have ended: %v", err)
				}
				if took := time.Since(began); took > 3*time.Second {
					t.Errorf("it ended after %v", took)
				}
				<-sent
				if asked != 1 {
					t.Errorf("%d questions were read", asked)
				}
				// A goroutine that still waits for this visitor would hold up the stop, and synctest fails for any that is left.
				began = time.Now()
				stop()
				if err := <-ended; err != nil || time.Since(began) >= stopTime {
					t.Errorf("the stop took %v: %v", time.Since(began), err)
				}
				if err := visitor.Close(); err != nil {
					t.Error(err)
				}
			})
		})
	}
}

// Real content is no reason to end a connection.
func TestTwoRequestsWithContent(t *testing.T) {
	t.Parallel()
	address, _, _ := start(t, answerer(func(_ context.Context, _ api.Cards, q api.Question) answers.Answer {
		return content(200, "no-store", q.Path[0])
	}))
	c, err := net.Dial("tcp", address)
	if err != nil {
		t.Fatal(err)
	}
	in := bufio.NewReader(c)
	for path, rest := range map[string]string{"length": "Content-Length: 3\r\n\r\nabc", "pieces": "Transfer-Encoding: chunked\r\n\r\n3\r\nabc\r\n0\r\n\r\n", "large": "Content-Length: 200000\r\n\r\n" + strings.Repeat("a", 200_000), "none": "\r\n"} {
		if _, err := io.WriteString(c, "POST /"+path+" HTTP/1.1\r\nHost: x\r\n"+rest); err != nil {
			t.Fatal(err)
		}
		answer, err := http.ReadResponse(in, nil)
		if err != nil {
			t.Fatalf("%s: %v", path, err)
		}
		if body, err := io.ReadAll(answer.Body); err != nil || string(body) != path || answer.Close {
			t.Errorf("%s: %q close=%v %v", path, body, answer.Close, err)
		}
	}
	if err := c.Close(); err != nil {
		t.Error(err)
	}
}
