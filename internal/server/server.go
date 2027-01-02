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

// Snapshot is what all answers are made from, and those that are finished. New prices make a new one, and requests that began with the old one end with it.
type Snapshot struct {
	Cards   api.Cards
	answers *answers.Store
}

// Live has the newest snapshot.
type Live struct {
	answerMemory int64
	now          atomic.Pointer[Snapshot]
}

// NewLive keeps at most answerMemory bytes of finished answers. For a moment after Publish there are those of the old snapshot as well.
func NewLive(c api.Cards, answerMemory int64) *Live {
	l := &Live{answerMemory: answerMemory}
	l.Publish(c)
	return l
}

// Publish is the only way to a snapshot, so new cards never come with answers made from the old ones.
func (l *Live) Publish(c api.Cards) {
	l.now.Store(&Snapshot{Cards: c, answers: answers.NewStore(l.answerMemory)})
}

func (l *Live) Get() *Snapshot { return l.now.Load() }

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

// mayShare says whether everybody who asks for this address gets the same. Only then is the answer made for all at once. A browser's question (OPTIONS) is about its own headers, and /health is about this moment.
func mayShare(method, target string) bool {
	if method != http.MethodGet && method != http.MethodHead {
		return false
	}
	target = strings.TrimPrefix(target, "/ja")
	return strings.HasPrefix(target, "/v1/") || strings.HasPrefix(target, "/v2/")
}

// finished gives the answer as it is sent to this visitor.
// The limits for each visitor (issue 110) belong in front of it. The work slots (issue 111) belong into make: who gets a kept answer, or waits for that of somebody else, does not need one.
func (s *Server) finished(r *http.Request) answers.Answer {
	// RequestURI is what the visitor wrote. Go's own r.URL reads many addresses in another way than a browser.
	target := seenAddress(r.RequestURI)
	zipped := acceptsGzip(strings.Join(r.Header.Values("Accept-Encoding"), ","))
	// One snapshot from here to the end.
	now := s.parts.Live.Get()
	makeIt := func() (answers.Answer, bool) { return s.make(r, target, zipped, now.Cards) }
	var a answers.Answer
	if mayShare(r.Method, target) {
		a = now.answers.GetOrMake(answers.Key{Target: target, Gzip: zipped}, makeIt)
	} else {
		a, _ = makeIt()
	}
	etag, known := a.Header.Get("ETag"), r.Header.Values("If-None-Match")
	if etag != "" && len(known) > 0 && alreadyHas(strings.Join(known, ","), etag) {
		// A map of its own, because an answer never changes.
		header := maps.Clone(a.Header)
		header.Del("Content-Type")
		header.Del("Content-Encoding")
		return answers.Answer{Status: http.StatusNotModified, Header: header}
	}
	return a
}

// make makes the whole answer, compressed when that is wanted, and says whether it may be sent again. Mistakes of ours become a 500.
func (s *Server) make(r *http.Request, target string, zipped bool, c api.Cards) (a answers.Answer, mayKeep bool) {
	defer func() {
		if problem := recover(); problem != nil {
			s.parts.Log.Error("an answer could not be made", "panic", problem, "stack", string(debug.Stack()))
			a, mayKeep = api.Failure(http.StatusInternalServerError), false
			a.Header.Set("Vary", "Accept-Encoding")
		}
	}()
	q, err := api.ReadTarget(r.Method, target, r.Header)
	if err != nil {
		a = api.Failure(http.StatusBadRequest)
	} else {
		// Not ended by the visitor leaving, because others may wait for the same answer.
		ctx, cancel := context.WithTimeout(context.WithoutCancel(r.Context()), s.parts.MaxSearch)
		defer cancel()
		a = s.parts.API.Answer(ctx, c, q)
	}
	a.Header = maps.Clone(a.Header)
	a.Header.Set("Vary", "Accept-Encoding")
	if a.Status == http.StatusOK && a.Header.Get("Cache-Control") != "no-store" {
		a.Header.Set("ETag", etagOf(a.Body))
		// The past prices of a card change at midnight, without new prices. Only the address that was read shows them: "/%70rices" is the same.
		mayKeep = len(q.Path) > 0 && q.Path[len(q.Path)-1] != "prices"
	}
	if zipped && len(a.Body) > worthZipping {
		if a.Body, err = s.zip(a.Body); err != nil {
			panic(err) // Writing into memory cannot fail.
		}
		a.Header.Set("Content-Encoding", "gzip")
	}
	return a, mayKeep
}
