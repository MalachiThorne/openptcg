// Package server owns connections: limits, slots, compression, slow visitors and the polite stop.
package server

import (
	"context"
	"log/slog"
	"net"
	"sync/atomic"
	"time"

	"experiments/shapes/internal/answers"
	"experiments/shapes/internal/api"
	"experiments/shapes/internal/limit"
	"experiments/shapes/internal/metrics"
)

// Snapshot is the cards and the answers made from them. New prices replace both at once, so an old answer cannot outlive its prices.
type Snapshot struct {
	Cards   api.Cards
	Answers *answers.Store
}

type Live struct{ now atomic.Pointer[Snapshot] }

func NewLive(s Snapshot) *Live     { l := &Live{}; l.Publish(s); return l }
func (l *Live) Publish(s Snapshot) { l.now.Store(&s) }
func (l *Live) Get() *Snapshot     { return l.now.Load() }

// Answerer is the API, and in tests whatever can go wrong.
type Answerer interface {
	Answer(ctx context.Context, c api.Cards, q api.Question) answers.Answer
}

type Parts struct {
	Live      *Live
	API       Answerer
	Visitors  *limit.Visitors
	Slots     *limit.Slots
	Visited   func(metrics.Visit)
	Log       *slog.Logger
	MaxSearch time.Duration
}

type Server struct{ parts Parts }

func New(p Parts) *Server { return &Server{p} }

// Serve returns when ctx ended and the polite stop is over.
func (s *Server) Serve(ctx context.Context, l net.Listener) error { panic("sketch") }
