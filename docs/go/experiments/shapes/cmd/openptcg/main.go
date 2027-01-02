// A sketch that compiles and does nothing. It fixes what the packages ask of each other, see ../../../../shapes.md.
package main

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	"experiments/shapes/internal/answers"
	"experiments/shapes/internal/api"
	"experiments/shapes/internal/cards"
	"experiments/shapes/internal/config"
	"experiments/shapes/internal/history"
	"experiments/shapes/internal/limit"
	"experiments/shapes/internal/metrics"
	"experiments/shapes/internal/prices"
	"experiments/shapes/internal/search"
	"experiments/shapes/internal/server"
)

func main() {
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	if err := run(ctx, os.Getenv, slog.Default()); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}

// run owns everything that lives as long as the program, and waits for all of it before it returns.
func run(ctx context.Context, getenv func(string) string, log *slog.Logger) error {
	cfg, err := config.Load(getenv)
	if err != nil {
		return err
	}
	english, err := cards.LoadEnglish(os.DirFS("."), cfg.DataDir, cfg.Images)
	if err != nil {
		return fmt.Errorf("loading the cards: %w", err)
	}
	saved, err := prices.Load(cfg.PricesDir)
	if err != nil {
		log.Error("Saved prices could not be read, starting without them", "err", err)
	}
	var past api.Past // stays really nil without a history: a nil *history.DB in here would not be nil
	if cfg.History {
		if db, err := history.Open(cfg.PricesDir); err != nil {
			log.Error("Price history is off", "err", err)
		} else {
			defer db.Close()
			past = db
		}
	}
	numbers := metrics.New(cfg.Version, time.Now)
	lists := api.Lists{Cards: search.NewLists(english.Cards()), Sets: search.NewLists(english.Sets())}
	live := server.NewLive(snapshotWith(cfg, english, lists, saved))
	refresher := prices.Refresher{Client: http.DefaultClient, Links: english.Links(), Now: time.Now, Log: log, Publish: func(p prices.Saved) {
		live.Publish(snapshotWith(cfg, english, lists, p))
	}}
	srv := server.New(server.Parts{
		Live: live, API: api.New(past, time.Now), Visitors: limit.New(cfg.RateLimit, cfg.MaxVisitor, time.Now),
		Slots: limit.NewSlots(cfg.Cores), Visited: numbers.Visit, Log: log,
	})
	listener, err := net.Listen("tcp", cfg.Address)
	if err != nil {
		return err
	}
	done := make(chan error, 1)
	go func() { done <- refresher.Run(ctx, saved) }()
	err = srv.Serve(ctx, listener)
	return errors.Join(err, <-done)
}

func snapshotWith(cfg config.Config, english *cards.Catalog, lists api.Lists, saved prices.Saved) server.Snapshot {
	return server.Snapshot{
		Cards:   api.Cards{English: prices.Apply(english, saved, cfg.PublicURL), EnglishLists: lists},
		Answers: answers.New(cfg.AnswerMemory),
	}
}
