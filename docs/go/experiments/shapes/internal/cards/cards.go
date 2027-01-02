// Package cards puts cards, sets and corrections together.
package cards

import (
	"io/fs"

	"experiments/shapes/internal/config"
	"experiments/shapes/internal/jsonvalue"
)

type (
	ID string
	// The two shops count their products separately, so a number of one must not reach the other.
	TCGplayerProduct  int
	CardmarketProduct int
)

type Link struct {
	TCGplayer  TCGplayerProduct
	Cardmarket CardmarketProduct
	Reverse    bool
}

// Catalog is all cards and sets of one language. Nothing in it changes after loading.
type Catalog struct {
	Cards    []jsonvalue.Value // in the usual order of a search
	Sets     []jsonvalue.Value
	CardByID map[ID]int // position in Cards
	SetByID  map[ID]int
	Links    map[ID]Link
}

func LoadEnglish(repository fs.FS, dataDir string, images config.Images) (*Catalog, error) {
	panic("sketch")
}
func LoadJapanese(repository fs.FS) (*Catalog, error) { panic("sketch") }

// WithCards returns a catalog with other cards at the same positions.
func (c *Catalog) WithCards(cards []jsonvalue.Value) *Catalog { panic("sketch") }
