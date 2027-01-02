// Throwaway. Does closing connections that never asked make the polite stop quick, and is nobody cut off who asks just before?
package main

import (
	"context"
	"fmt"
	"io"
	"net"
	"net/http"
	"sync"
	"time"
)

// try stops in one of three ways: "plain" is Shutdown alone, "close unused" also closes connections that never asked after half a second,
// "wait first" takes nobody new in, waits that half second, and only then calls Shutdown.
func try(way string) {
	var mu sync.Mutex
	unused := map[net.Conn]bool{}
	srv := &http.Server{
		Handler: http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if r.URL.Path == "/slow" {
				time.Sleep(time.Second)
			}
			io.WriteString(w, "ok")
		}),
		ConnState: func(c net.Conn, s http.ConnState) {
			mu.Lock()
			defer mu.Unlock()
			if s == http.StateNew {
				unused[c] = true
			} else {
				delete(unused, c)
			}
		},
	}
	l, _ := net.Listen("tcp", "127.0.0.1:0")
	go srv.Serve(l)
	dial := func() net.Conn { c, _ := net.Dial("tcp", l.Addr().String()); return c }
	ask := func(c net.Conn, path string) string {
		fmt.Fprintf(c, "GET %s HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n", path)
		b, err := io.ReadAll(c)
		return fmt.Sprint(len(b) > 0 && err == nil)
	}
	dial() // a browser's spare connection
	late := dial()
	got := make(chan string, 2)
	go func() { got <- "a slow answer that was underway: " + ask(dial(), "/slow") }()
	time.Sleep(100 * time.Millisecond)
	start := time.Now()
	go func() {
		time.Sleep(200 * time.Millisecond)
		got <- "asked 0.2 s after the stop began, on an open connection: " + ask(late, "/")
	}()
	closeUnused := func() {
		mu.Lock()
		defer mu.Unlock()
		for c := range unused {
			c.Close()
		}
	}
	switch way {
	case "close unused":
		time.AfterFunc(500*time.Millisecond, closeUnused)
	case "wait first":
		l.Close()
		srv.SetKeepAlivesEnabled(false)
		time.Sleep(500 * time.Millisecond)
		closeUnused()
	}
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	err := srv.Shutdown(ctx)
	fmt.Println(way, "| stopped after", time.Since(start).Round(10*time.Millisecond), err, "|", <-got, "|", <-got)
}

func main() {
	for range 3 {
		for _, way := range []string{"plain", "close unused", "wait first"} {
			try(way)
		}
	}
}
