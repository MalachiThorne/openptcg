// A throwaway server: "stock" is net/http and chi as anybody would write them, "fixed" adds what the plan proposes at the edge.
package main

import (
	"bytes"
	"fmt"
	"net"
	"net/http"
	"os"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"
)

func fail(w http.ResponseWriter, code int, text string) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set("Access-Control-Allow-Origin", "*")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(code)
	fmt.Fprintf(w, `{"error":{"message":"%s","code":%d}}`, text, code)
}

// net/http answers some bad requests by itself, in plain text. Only it writes these exact lines, because our own answers are always JSON.
type listener struct{ net.Listener }
type conn struct{ *net.TCPConn }

func (l listener) Accept() (net.Conn, error) {
	c, err := l.Listener.Accept()
	if err != nil {
		return nil, err
	}
	return &conn{c.(*net.TCPConn)}, nil
}
func (c *conn) Write(b []byte) (int, error) {
	head, _, ok := bytes.Cut(b, []byte("\r\nContent-Type: text/plain; charset=utf-8\r\nConnection: close\r\n\r\n"))
	if ok && bytes.HasPrefix(head, []byte("HTTP/1.1 4")) && !bytes.Contains(head, []byte("\r\n")) {
		status := string(head[9:12])
		if status != "431" {
			status = "400"
		}
		line := map[string]string{"400": "Bad Request", "431": "Request Header Fields Too Large"}[status]
		body := `{"error":{"message":"…","code":` + status + `}}`
		_, err := c.TCPConn.Write(fmt.Appendf(nil, "HTTP/1.1 %s %s\r\nContent-Type: application/json; charset=utf-8\r\nAccess-Control-Allow-Origin: *\r\nCache-Control: no-store\r\nConnection: close\r\nContent-Length: %d\r\n\r\n%s", status, line, len(body), body))
		return len(b), err
	}
	return c.TCPConn.Write(b)
}
func main() {
	r := chi.NewRouter()
	r.Get("/v2/cards", func(w http.ResponseWriter, r *http.Request) { fmt.Fprintf(w, "q=%q", r.URL.Query().Get("q")) })
	r.Get("/v2/cards/{id}", func(w http.ResponseWriter, r *http.Request) { fmt.Fprintf(w, "id=%q", chi.URLParam(r, "id")) })
	srv := &http.Server{Handler: r, ReadHeaderTimeout: 60 * time.Second, MaxHeaderBytes: 16 << 10}
	l, err := net.Listen("tcp", "127.0.0.1:"+os.Args[2])
	if err != nil {
		panic(err)
	}
	if os.Args[1] == "fixed" {
		l = listener{l}
		srv.MaxHeaderBytes = 12 << 10 // net/http adds 4 KB of slack of its own
		inner := http.Handler(r)
		srv.Handler = http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if r.Method == "OPTIONS" {
				w.Header().Set("Access-Control-Allow-Origin", "*")
				w.WriteHeader(204)
				return
			}
			if r.Method != "GET" && r.Method != "HEAD" {
				fail(w, 405, "Method not allowed.")
				return
			}
			// chi sees the address without empty parts, and HEAD as the GET it is.
			path := "/" + strings.Join(strings.FieldsFunc(r.URL.EscapedPath(), func(c rune) bool { return c == '/' }), "/")
			ctx := chi.NewRouteContext()
			ctx.RoutePath, ctx.RouteMethod = path, "GET"
			r2 := r.WithContext(contextWith(r, ctx))
			inner.ServeHTTP(w, r2)
		})
	}
	fmt.Println(srv.Serve(l))
}
