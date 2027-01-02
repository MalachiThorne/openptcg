// Package cards puts cards, sets and corrections together.
package cards

import (
	"io/fs"
	"iter"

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
// Its parts come from functions, because whoever got the slice or the map itself could change it.
type Catalog struct{}

func (c *Catalog) Cards() List                       { panic("sketch") } // in the usual order of a search
func (c *Catalog) Sets() List                        { panic("sketch") }
func (c *Catalog) CardAt(id ID) (place int, ok bool) { panic("sketch") } // in Cards
func (c *Catalog) SetAt(id ID) (place int, ok bool)  { panic("sketch") }
func (c *Catalog) Link(id ID) Link                   { panic("sketch") }
func (c *Catalog) Links() iter.Seq2[ID, Link]        { panic("sketch") }

// List is a list that nobody can change.
type List struct{}

func (l List) Len() int                             { panic("sketch") }
func (l List) At(i int) jsonvalue.Value             { panic("sketch") }
func (l List) All() iter.Seq2[int, jsonvalue.Value] { panic("sketch") }

func LoadEnglish(repository fs.FS, dataDir string, images config.Images) (*Catalog, error) {
	panic("sketch")
}
func LoadJapanese(repository fs.FS) (*Catalog, error) { panic("sketch") }

// WithCards returns a catalog with other cards at the same positions.
func (c *Catalog) WithCards(cards []jsonvalue.Value) *Catalog { panic("sketch") }
