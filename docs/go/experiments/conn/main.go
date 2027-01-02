// Slow readers, a polite stop, repeated headers, and gzip, each in a few seconds.
package main

import (
	"bufio"
	"bytes"
	"compress/gzip"
	"context"
	"fmt"
	"io"
	"net"
	"net/http"
	"os"
	"time"

	kgzip "github.com/klauspost/compress/gzip"
)

const stall = 1500 * time.Millisecond

func main() {
	big := bytes.Repeat([]byte("x"), 40<<20)
	done := make(chan string, 4)
	mux := http.NewServeMux()
	mux.HandleFunc("/whole", func(w http.ResponseWriter, r *http.Request) { // one deadline for everything, like http.Server.WriteTimeout
		http.NewResponseController(w).SetWriteDeadline(time.Now().Add(stall))
		_, err := w.Write(big)
		done <- fmt.Sprint("one deadline: ", err)
	})
	mux.HandleFunc("/pieces", func(w http.ResponseWriter, r *http.Request) { // progress starts the time again, as today
		c := http.NewResponseController(w)
		start := time.Now()
		for b := big; len(b) > 0; b = b[min(len(b), 64<<10):] {
			c.SetWriteDeadline(time.Now().Add(stall))
			if _, err := w.Write(b[:min(len(b), 64<<10)]); err != nil {
				done <- fmt.Sprint("in pieces, cut off after ", time.Since(start).Round(100*time.Millisecond), ": ", err)
				return
			}
		}
		done <- fmt.Sprint("in pieces, finished after ", time.Since(start).Round(100*time.Millisecond))
	})
	mux.HandleFunc("/header", func(w http.ResponseWriter, r *http.Request) {
		fmt.Fprintf(w, "Get gives %q, all are %q", r.Header.Get("X-Forwarded-For"), r.Header["X-Forwarded-For"])
	})
	l, _ := net.Listen("tcp", "127.0.0.1:0")
	srv := &http.Server{Handler: mux}
	go srv.Serve(l)
	ask := func(path, more string) net.Conn {
		c, _ := net.Dial("tcp", l.Addr().String())
		fmt.Fprintf(c, "GET %s HTTP/1.1\r\nHost: x\r\n%s\r\n", path, more)
		return c
	}
	slow := func(c net.Conn, d time.Duration) {
		c.(*net.TCPConn).SetReadBuffer(64 << 10)
		b := make([]byte, 1<<20)
		for end := time.Now().Add(d); time.Now().Before(end); time.Sleep(150 * time.Millisecond) {
			if _, err := io.ReadFull(c, b); err != nil {
				return
			}
		}
	}
	for _, path := range []string{"/whole", "/pieces"} {
		go slow(ask(path, ""), 8*time.Second)
		fmt.Println("a slow reader that keeps reading,", <-done)
	}
	c := ask("/pieces", "")
	fmt.Println("a visitor who reads nothing,", <-done)
	c.Close()
	c = ask("/header", "X-Forwarded-For: 6.6.6.6\r\nX-Forwarded-For: 203.0.113.9\r\nConnection: close\r\n")
	res, _ := http.ReadResponse(bufio.NewReader(c), nil)
	b, _ := io.ReadAll(res.Body)
	fmt.Println(string(b))
	// A browser's spare connection that has asked nothing.
	net.Dial("tcp", l.Addr().String())
	time.Sleep(50 * time.Millisecond)
	start := time.Now()
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	fmt.Println("polite stop with one unused connection:", srv.Shutdown(ctx), time.Since(start).Round(100*time.Millisecond))
	page, _ := os.ReadFile(os.Args[1] + "/cards.jsonl")
	page = page[:800_000]
	for _, size := range []int{3_000, 100_000, 800_000} {
		var s, k bytes.Buffer
		t := time.Now()
		for i := 0; i < 20; i++ {
			s.Reset()
			z := gzip.NewWriter(&s)
			z.Write(page[:size])
			z.Close()
		}
		a := time.Since(t) / 20
		t = time.Now()
		for i := 0; i < 20; i++ {
			k.Reset()
			z := kgzip.NewWriter(&k)
			z.Write(page[:size])
			z.Close()
		}
		fmt.Printf("gzip %d bytes: compress/gzip %d in %v | klauspost %d in %v\n", size, s.Len(), a, k.Len(), time.Since(t)/20)
	}
}
