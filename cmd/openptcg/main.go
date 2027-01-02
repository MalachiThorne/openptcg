// The Go version of the server. It answers /v2, /ja/v2, /v1 and /health, and is not finished: docs/go/migration.md has the plan. It is not what is published.
package main

import (
	"context"
	"fmt"
	"io"
	"log/slog"
	"net"
	"os"
	"os/signal"
	"runtime/debug"
	"syscall"
	"time"

	"github.com/malachithorne/openptcg"
	"github.com/malachithorne/openptcg/internal/api"
	"github.com/malachithorne/openptcg/internal/cards"
	"github.com/malachithorne/openptcg/internal/config"
	"github.com/malachithorne/openptcg/internal/server"
)

func main() {
	ctx, cancel := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer cancel()
	listen := func(ctx context.Context, address string) (net.Listener, error) {
		return new(net.ListenConfig).Listen(ctx, "tcp", address)
	}
	if err := run(ctx, os.Getenv, listen, os.Stdout); err != nil {
		fmt.Fprintln(os.Stderr, "Error:", err)
		os.Exit(1)
	}
}

// run is the whole program. It returns when ctx ends, or with what keeps it from working.
func run(ctx context.Context, getenv func(string) string, listen func(ctx context.Context, address string) (net.Listener, error), out io.Writer) error {
	settings, err := config.Load(getenv)
	if err != nil {
		return err
	}
	log := slog.New(slog.NewTextHandler(out, nil))
	info, _ := debug.ReadBuildInfo()
	log.Info("openptcg in Go, which is not finished", "built from", versionOf(info))

	english, err := cards.LoadEnglish(openptcg.Files(), settings.DataDir, settings.Images)
	if err != nil {
		return err
	}
	now := api.Cards{English: english, EnglishLists: api.NewLists(english)}
	if settings.Japanese {
		if now.Japanese, err = cards.LoadJapanese(openptcg.Files()); err != nil {
			return err
		}
		now.JapaneseLists = api.NewLists(now.Japanese)
	}
	s := server.New(server.Parts{
		Live:      server.NewLive(server.Snapshot{Cards: now}),
		API:       api.New(api.Parts{Version: settings.Version, Now: time.Now, Log: log}),
		MaxSearch: settings.MaxSearch,
		Log:       log,
	})
	l, err := listen(ctx, settings.Address)
	if err != nil {
		return err
	}
	if now.Japanese != nil {
		log.Info(fmt.Sprintf("Serving %d Japanese cards at /ja/v2", now.Japanese.Cards().Len()))
	}
	port := l.Addr().(*net.TCPAddr).Port
	// The tests and our scripts wait for "cards on port".
	log.Info(fmt.Sprintf("Serving %d cards on port %d, public address %s", english.Cards().Len(), port, settings.PublicURL))
	return s.Serve(ctx, l)
}

// versionOf names the commit that the program was built from, as Go writes it into every program it builds inside a git folder.
// The first 12 characters, because that is how a published version is called (see .github/workflows/ci.yml).
func versionOf(info *debug.BuildInfo) string {
	if info == nil {
		return "dev"
	}
	version, changed := "dev", ""
	for _, setting := range info.Settings {
		switch {
		case setting.Key == "vcs.revision" && len(setting.Value) >= 12:
			version = setting.Value[:12]
		case setting.Key == "vcs.modified" && setting.Value == "true":
			changed = " with changes"
		}
	}
	return version + changed
}
