// Package server owns the connections. It reads what arrives, lets api make the answer, and sends it.
// What it does not have yet: docs/go/migration.md, phase 4.
package server

import (
	"compress/gzip"
	"context"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"maps"
	"net"
	"net/http"
	"runtime/debug"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/malachithorne/openptcg/internal/answers"
	"github.com/malachithorne/openptcg/internal/api"
)

// Snapshot is what all answers are made from. New prices make a new one, and requests that began with the old one end with it.
type Snapshot struct{ Cards api.Cards }

// Live has the newest snapshot.
type Live struct{ now atomic.Pointer[Snapshot] }

func NewLive(s Snapshot) *Live {
	l := &Live{}
	l.Publish(s)
	return l
}

func (l *Live) Publish(s Snapshot) { l.now.Store(&s) }
func (l *Live) Get() *Snapshot     { return l.now.Load() }

// Answerer makes the answer to a question. It is the API, and in tests whatever can go wrong.
type Answerer interface {
	Answer(ctx context.Context, c api.Cards, q api.Question) answers.Answer
}

// Parts is what a server needs from outside.
type Parts struct {
	Live      *Live
	API       Answerer
	MaxSearch time.Duration // for one search together with its sorting
	Log       *slog.Logger
}

// Server answers over HTTP.
type Server struct {
	parts   Parts
	zippers zippers
}

func New(parts Parts) *Server { return &Server{parts: parts} }

// zippers keeps used ones. Each has 800 KB of tables, too much to make new for every answer.
type zippers struct{ pool sync.Pool }

func (z *zippers) Get() *gzip.Writer {
	if w, ok := z.pool.Get().(*gzip.Writer); ok {
		return w
	}
	return gzip.NewWriter(nil)
}

func (z *zippers) Put(w *gzip.Writer) { z.pool.Put(w) }

// stopTime is how long answers that are on their way may take after the program was asked to stop.
const stopTime = 5 * time.Second

// connKey finds the connection of a request in its context.
type connKey struct{}

// web has the limits of decision 4 in docs/go/decisions.md that need nothing else. Those for the size are above what the layer in conn.go lets through.
func (s *Server) web() *http.Server {
	return &http.Server{
		Handler: s, ReadHeaderTimeout: headTime, IdleTimeout: 3 * time.Minute, MaxHeaderBytes: 4 * maxHead, MaxHeaderValueCount: maxHead,
		DisableGeneralOptionsHandler: true, // It would answer "OPTIONS *" itself, without the headers that browsers ask for.
		ConnContext:                  func(ctx context.Context, c net.Conn) context.Context { return context.WithValue(ctx, connKey{}, c) },
		ErrorLog:                     slog.NewLogLogger(s.parts.Log.Handler(), slog.LevelWarn),
	}
}

// Serve returns when ctx ended and the last answers are sent, or when nobody can be let in any more.
func (s *Server) Serve(ctx context.Context, l net.Listener) error {
	web := s.web()
	failed := make(chan error, 1)
	go func() { failed <- web.Serve(listener{l}) }()
	select {
	case err := <-failed:
		return fmt.Errorf("serving: %w", err)
	case <-ctx.Done():
	}
	// ctx is over, and the stop needs its own time.
	last, cancel := context.WithTimeout(context.WithoutCancel(ctx), stopTime)
	defer cancel()
	err := web.Shutdown(last)
	if errors.Is(err, context.DeadlineExceeded) {
		// Somebody is slow. That is no mistake of ours, and the others have their answers.
		err = web.Close()
	}
	<-failed
	if err != nil {
		return fmt.Errorf("stopping: %w", err)
	}
	return nil
}

// Nobody needs to send content to an API that can only be read. Who does has this much time for it, and may send this much. Then the connection ends with the answer.
const (
	contentTime = 500 * time.Millisecond
	mostContent = 256 << 10
)

// skipContent reads past what came with a request, and says whether all of it arrived, so that the next question on the connection can be read.
// net/http would do it before it sends the answer, but without a time limit: whoever announces content and sends none would hold the connection and a finished answer forever.
func (s *Server) skipContent(w http.ResponseWriter, r *http.Request) bool {
	if r.ContentLength == 0 {
		return true
	}
	line := http.NewResponseController(w)
	if err := line.SetReadDeadline(time.Now().Add(contentTime)); err != nil {
		s.parts.Log.Debug("no time limit for the content of a request", "error", err)
		return false
	}
	// After an error the limit stays, because net/http tries to read the rest once more.
	// The last byte of an announced length is the end as well. net/http knows that, and already listens for the next request.
	if n, err := io.CopyN(io.Discard, r.Body, mostContent+1); !errors.Is(err, io.EOF) && n != r.ContentLength {
		return false
	}
	return line.SetReadDeadline(time.Time{}) == nil
}

// ServeHTTP is called by net/http for each request, each in a goroutine of its own.
func (s *Server) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	// Before the answer is made, so that nobody makes us keep one while we wait.
	isWhole := s.skipContent(w, r)
	if !isWhole {
		w.Header().Set("Connection", "close")
	}
	a := s.finished(r)
	maps.Copy(w.Header(), a.Header)
	if a.Status != http.StatusNoContent && a.Status != http.StatusNotModified {
		w.Header().Set("Content-Length", strconv.Itoa(len(a.Body)))
	}
	w.WriteHeader(a.Status)
	if r.Method != http.MethodHead && len(a.Body) > 0 {
		if _, err := w.Write(a.Body); err != nil {
			// The visitor has left. Nobody else has to know.
			s.parts.Log.Debug("an answer was not sent", "error", err)
		}
	}
	if !isWhole {
		if err := endBehindAnswer(w, r); err != nil {
			s.parts.Log.Debug("the visitor left before the end", "error", err)
		}
	}
}

// endBehindAnswer ends a connection whose visitor may still send content. net/http would close it at once when little of it is left, and the answer could be lost.
func endBehindAnswer(w http.ResponseWriter, r *http.Request) error {
	if err := http.NewResponseController(w).Flush(); err != nil {
		return err
	}
	if c, ok := r.Context().Value(connKey{}).(*conn); ok {
		return c.end()
	}
	return nil
}

// finished gives the answer as it is sent: with its ETag, and compressed for those who understand it. Mistakes of ours become a 500.
func (s *Server) finished(r *http.Request) (a answers.Answer) {
	defer func() {
		if problem := recover(); problem != nil {
			s.parts.Log.Error("an answer could not be made", "panic", problem, "stack", string(debug.Stack()))
			a = api.Failure(http.StatusInternalServerError)
			a.Header.Set("Vary", "Accept-Encoding")
		}
	}()
	a = s.answer(r)
	// A map of its own, because an answer never changes.
	a.Header = maps.Clone(a.Header)
	a.Header.Set("Vary", "Accept-Encoding")
	if a.Status == http.StatusOK && a.Header.Get("Cache-Control") != "no-store" {
		etag := etagOf(a.Body)
		a.Header.Set("ETag", etag)
		if known := r.Header.Values("If-None-Match"); len(known) > 0 && alreadyHas(strings.Join(known, ","), etag) {
			a.Header.Del("Content-Type")
			return answers.Answer{Status: http.StatusNotModified, Header: a.Header}
		}
	}
	if len(a.Body) > worthZipping && acceptsGzip(strings.Join(r.Header.Values("Accept-Encoding"), ",")) {
		zipped, err := s.zip(a.Body)
		if err != nil {
			panic(err) // Writing into memory cannot fail.
		}
		a.Body = zipped
		a.Header.Set("Content-Encoding", "gzip")
	}
	return a
}

func (s *Server) answer(r *http.Request) answers.Answer {
	// RequestURI is what the visitor wrote. Go's own r.URL reads many addresses in another way than a browser.
	q, err := api.ReadTarget(r.Method, seenAddress(r.RequestURI), r.Header)
	if err != nil {
		return api.Failure(http.StatusBadRequest)
	}
	// Not ended by the visitor leaving: from issue 109 on, others may wait for the same answer.
	ctx, cancel := context.WithTimeout(context.WithoutCancel(r.Context()), s.parts.MaxSearch)
	defer cancel()
	return s.parts.API.Answer(ctx, s.parts.Live.Get().Cards, q)
}
