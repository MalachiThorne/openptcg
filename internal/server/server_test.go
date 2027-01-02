package server

import (
	"bufio"
	"bytes"
	"compress/gzip"
	"context"
	"fmt"
	"io"
	"log/slog"
	"net"
	"net/http"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/malachithorne/openptcg/internal/answers"
	"github.com/malachithorne/openptcg/internal/api"
	"github.com/malachithorne/openptcg/internal/config"
)

type answerer func(ctx context.Context, c api.Cards, q api.Question) answers.Answer

func (f answerer) Answer(ctx context.Context, c api.Cards, q api.Question) answers.Answer {
	return f(ctx, c, q)
}

// safe is a log that several goroutines write.
type safe struct {
	lock sync.Mutex
	text bytes.Buffer
}

func (s *safe) Write(b []byte) (int, error) {
	s.lock.Lock()
	defer s.lock.Unlock()
	return s.text.Write(b)
}

func (s *safe) String() string {
	s.lock.Lock()
	defer s.lock.Unlock()
	return s.text.String()
}

// start serves on this computer only. stop waits for the end of Serve.
func start(t testing.TB, a Answerer) (address string, log *safe, stop func() error) {
	t.Helper()
	log = &safe{}
	s := New(Parts{Live: NewLive(api.Cards{}, 1<<20), API: a, MaxSearch: config.NoLimit, Log: slog.New(slog.NewTextHandler(log, nil))})
	l, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithCancel(context.Background())
	ended := make(chan error, 1)
	go func() { ended <- s.Serve(ctx, l) }()
	stop = sync.OnceValue(func() error { cancel(); return <-ended })
	t.Cleanup(func() {
		if err := stop(); err != nil {
			t.Error(err)
		}
	})
	return l.Addr().String(), log, stop
}

// get shows the answer as it was sent, without the unpacking that Go's client does by itself.
func get(t testing.TB, method, url string, header http.Header) (*http.Response, string) {
	t.Helper()
	r, err := http.NewRequestWithContext(t.Context(), method, url, nil)
	if err != nil {
		t.Fatal(err)
	}
	r.Header = http.Header{"Accept-Encoding": {"identity"}}
	for name, values := range header {
		r.Header[name] = values
	}
	w, err := http.DefaultTransport.RoundTrip(r)
	if err != nil {
		t.Fatal(err)
	}
	defer w.Body.Close()
	body, err := io.ReadAll(w.Body)
	if err != nil {
		t.Fatal(err)
	}
	return w, string(body)
}

// content answers with a body of any length, in the form of the API.
func content(status int, keep, body string) answers.Answer {
	return answers.Answer{Status: status, Body: []byte(body), Header: http.Header{"Content-Type": {"application/json; charset=utf-8"}, "Cache-Control": {keep}}}
}

func TestPackingAndKnownAnswers(t *testing.T) {
	t.Parallel()
	long := strings.Repeat("Pokémon ", 1000)
	address, _, _ := start(t, answerer(func(_ context.Context, _ api.Cards, q api.Question) answers.Answer {
		switch q.Path[0] {
		case "long":
			return content(200, "public, max-age=300", long)
		case "edge":
			return content(200, "public, max-age=300", strings.Repeat("a", 1024))
		case "health":
			return content(200, "no-store", "{}")
		}
		return content(404, "no-store", long)
	}))
	tag := etagOf([]byte(long))
	for _, c := range []struct {
		path     string
		header   http.Header
		status   int
		encoding string
		tagged   bool
	}{
		{"/long", nil, 200, "", true},
		{"/long", http.Header{"Accept-Encoding": {"gzip, br"}}, 200, "gzip", true},
		{"/long", http.Header{"Accept-Encoding": {"br", "GZIP ; q=0.5"}}, 200, "gzip", true},
		{"/long", http.Header{"Accept-Encoding": {"gzip;q=0"}}, 200, "", true},
		{"/long", http.Header{"Accept-Encoding": {"gzip; q=0.00, br"}}, 200, "", true},
		{"/long", http.Header{"Accept-Encoding": {"gzip;q=0, gzip"}}, 200, "gzip", true},
		{"/edge", http.Header{"Accept-Encoding": {"gzip"}}, 200, "", true},
		{"/long", http.Header{"If-None-Match": {tag}}, 304, "", true},
		{"/long", http.Header{"If-None-Match": {`"a"`, `"b", ` + tag[2:]}, "Accept-Encoding": {"gzip"}}, 304, "", true},
		{"/long", http.Header{"If-None-Match": {" * "}}, 304, "", true},
		{"/long", http.Header{"If-None-Match": {`"a"`}}, 200, "", true},
		{"/health", http.Header{"If-None-Match": {"*"}}, 200, "", false},
		{"/other", http.Header{"If-None-Match": {"*"}, "Accept-Encoding": {"gzip"}}, 404, "gzip", false},
	} {
		got, body := get(t, "GET", "http://"+address+c.path, c.header)
		if got.StatusCode != c.status || got.Header.Get("Content-Encoding") != c.encoding || (got.Header.Get("ETag") != "") != c.tagged || got.Header.Get("Vary") != "Accept-Encoding" {
			t.Errorf("%s %v: %d %v", c.path, c.header, got.StatusCode, got.Header)
		}
		if c.status == 304 && (body != "" || got.Header.Get("Content-Type") != "" || got.Header.Get("Content-Length") != "") {
			t.Errorf("%s %v: a 304 has no content: %q %v", c.path, c.header, body, got.Header)
		}
		if c.encoding == "gzip" {
			r, err := gzip.NewReader(strings.NewReader(body))
			if err != nil {
				t.Fatal(err)
			}
			if plain, err := io.ReadAll(r); err != nil || string(plain) != long {
				t.Errorf("%s: unpacked it is something else: %v", c.path, err)
			}
		}
		head, nothing := get(t, "HEAD", "http://"+address+c.path, c.header)
		got.Header.Del("Date")
		head.Header.Del("Date")
		if nothing != "" || head.StatusCode != got.StatusCode || fmt.Sprint(head.Header) != fmt.Sprint(got.Header) {
			t.Errorf("%s %v: HEAD says %d %v, GET %d %v", c.path, c.header, head.StatusCode, head.Header, got.StatusCode, got.Header)
		}
	}
}

func TestETagIsTheOneOfNode(t *testing.T) {
	t.Parallel()
	// node -p "crypto.hash('sha1', '{\"data\":[]}', 'base64url')"
	if got := etagOf([]byte(`{"data":[]}`)); got != `W/"EFAlOux7Kcr_ZEgGkn2r-oFAbu4"` {
		t.Error(got)
	}
}

// A panic is a 500 for the one who asked. Everybody else gets their answer, also on the same connection and at the same time.
func TestAPanicHarmsNobodyElse(t *testing.T) {
	t.Parallel()
	waiting, goOn := make(chan struct{}), make(chan struct{})
	address, log, _ := start(t, answerer(func(_ context.Context, _ api.Cards, q api.Question) answers.Answer {
		switch q.Path[0] {
		case "broken":
			var nobody *api.API
			panic(fmt.Sprintf("C:/secret/%p", nobody))
		case "slow":
			close(waiting)
			<-goOn
		}
		return content(200, "public, max-age=300", `{"path":"`+q.Path[0]+`"}`)
	}))
	slow := make(chan string, 1)
	go func() {
		w, err := http.Get("http://" + address + "/slow")
		if err != nil {
			slow <- err.Error()
			return
		}
		defer w.Body.Close()
		body, err := io.ReadAll(w.Body)
		slow <- fmt.Sprint(w.StatusCode, string(body), err)
	}()
	<-waiting
	for range 3 {
		got, body := get(t, "GET", "http://"+address+"/broken", nil)
		if got.StatusCode != 500 || body != `{"error":{"message":"Something went wrong on our end.","code":500}}` || got.Header.Get("Access-Control-Allow-Origin") != "*" || got.Header.Get("Cache-Control") != "no-store" || got.Header.Get("Vary") != "Accept-Encoding" || got.Header.Get("ETag") != "" {
			t.Errorf("%d %v %s", got.StatusCode, got.Header, body)
		}
		if got, body := get(t, "GET", "http://"+address+"/fine", nil); got.StatusCode != 200 || body != `{"path":"fine"}` {
			t.Errorf("%d %s", got.StatusCode, body)
		}
	}
	close(goOn)
	if got := <-slow; got != `200{"path":"slow"}<nil>` {
		t.Error(got)
	}
	if got := log.String(); strings.Count(got, "C:/secret/") != 3 || !strings.Contains(got, "server_test.go") {
		t.Errorf("the log has to name the place: %s", got)
	}
}

// The address arrives as the visitor wrote it, and our own reader decides.
func TestOddAddresses(t *testing.T) {
	t.Parallel()
	address, _, _ := start(t, answerer(func(_ context.Context, _ api.Cards, q api.Question) answers.Answer {
		return content(200, "no-store", fmt.Sprintf("%q %q", q.Path, q.Params))
	}))
	for target, want := range map[string]string{
		"*":                                 `200 ["*"] []`,
		"/v2//cards/a%2Fb/?q=a;b&q=%zz&x=+": `200 ["v2" "cards" "a/b"] [{"q" "a;b"} {"q" "%zz"} {"x" " "}]`,
		`/x/../v2\sets`:                     `200 ["v2" "sets"] []`,
		"http://a:80/v2?b":                  `200 ["v2"] [{"b" ""}]`,
		"//a/v2":                            `200 ["v2"] []`,
		"//":                                `400 {"error":{"message":"Bad Request. Your request is either malformed, or is missing one or more required fields.","code":400}}`,
		"/v2?q=é":                           `400 {"error":{"message":"Bad Request. Your request is either malformed, or is missing one or more required fields.","code":400}}`,
		"/v2/%FF":                           `400 {"error":{"message":"Bad Request. Your request is either malformed, or is missing one or more required fields.","code":400}}`,
	} {
		method := "GET"
		if target == "*" {
			method = "OPTIONS"
		}
		c, err := net.Dial("tcp", address)
		if err != nil {
			t.Fatal(err)
		}
		if _, err := fmt.Fprintf(c, "%s %s HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n", method, target); err != nil {
			t.Fatal(err)
		}
		w, err := http.ReadResponse(bufio.NewReader(c), nil)
		if err != nil {
			t.Fatalf("%s: %v", target, err)
		}
		body, err := io.ReadAll(w.Body)
		if got := fmt.Sprintf("%d %s", w.StatusCode, body); got != want || err != nil {
			t.Errorf("%s: %s %v, not %s", target, got, err, want)
		}
		if err := c.Close(); err != nil {
			t.Error(err)
		}
	}
}

// The search gets its own time, and is not over because its visitor left.
func TestTimeOfASearch(t *testing.T) {
	t.Parallel()
	left := make(chan struct{})
	over := make(chan error, 1)
	s := New(Parts{Live: NewLive(api.Cards{}, 1<<20), MaxSearch: time.Hour, Log: slog.New(slog.DiscardHandler), API: answerer(func(ctx context.Context, _ api.Cards, _ api.Question) answers.Answer {
		<-left
		if until, ok := ctx.Deadline(); !ok || time.Until(until) > time.Hour || time.Until(until) < time.Hour-time.Minute {
			t.Errorf("it may take until %v", until)
		}
		over <- ctx.Err()
		return content(200, "no-store", "{}")
	})})
	visitor, leave := context.WithCancel(t.Context())
	r, err := http.NewRequestWithContext(visitor, "GET", "/", nil)
	if err != nil {
		t.Fatal(err)
	}
	r.RequestURI = "/"
	leave()
	close(left)
	s.finished(r)
	if err := <-over; err != nil {
		t.Error(err)
	}
}

func TestStopWaitsForTheLastAnswer(t *testing.T) {
	t.Parallel()
	asked, goOn := make(chan struct{}), make(chan struct{})
	address, _, stop := start(t, answerer(func(context.Context, api.Cards, api.Question) answers.Answer {
		close(asked)
		<-goOn
		return content(200, "no-store", "{}")
	}))
	last := make(chan int, 1)
	go func() {
		w, err := http.Get("http://" + address)
		if err != nil {
			last <- 0
			return
		}
		defer w.Body.Close()
		last <- w.StatusCode
	}()
	<-asked
	ended := make(chan error, 1)
	go func() { ended <- stop() }()
	close(goOn)
	if status := <-last; status != 200 {
		t.Errorf("the last visitor got %d", status)
	}
	if err := <-ended; err != nil {
		t.Error(err)
	}
}
