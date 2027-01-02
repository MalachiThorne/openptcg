// Package prices downloads, checks and saves prices, and puts them on cards.
package prices

import (
	"context"
	"iter"
	"log/slog"
	"net/http"
	"time"

	"experiments/shapes/internal/cards"
)

// Saved is what prices.json holds. A shop without prices is nil.
type Saved struct {
	TCGplayer  *Shop[cards.TCGplayerProduct]
	Cardmarket *Shop[cards.CardmarketProduct]
}

type Shop[P comparable] struct {
	UpdatedAt string // 2026/12/30
	Products  map[P]map[string]float64
}

func Load(dir string) (Saved, error) { panic("sketch") }
func Save(dir string, s Saved) error { panic("sketch") }

// Apply returns a new catalog. The old one goes on serving the requests that began with it.
func Apply(c *cards.Catalog, s Saved, publicURL string) *cards.Catalog { panic("sketch") }

// Refresher is the only one that downloads, and it does one thing at a time.
type Refresher struct {
	Client  *http.Client
	Links   iter.Seq2[cards.ID, cards.Link]
	Now     func() time.Time
	Log     *slog.Logger
	Publish func(Saved)
}

// Run returns when ctx ends.
func (r Refresher) Run(ctx context.Context, start Saved) error { panic("sketch") }
