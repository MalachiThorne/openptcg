// Package shops reads the two shops' product lists.
package shops

import (
	"context"

	"experiments/shapes/internal/cards"
)

// NameKey and NumberKey are texts that can be compared between a shop and us.
type (
	NameKey   string
	NumberKey string
)

type Product struct {
	ID     cards.TCGplayerProduct
	Group  int
	Name   NameKey
	Number NumberKey
	Plain  bool
}

// Lists downloads each list once, and reads the saved copy after that.
type Lists struct{ folder string }

func Open(folder string) *Lists                                   { panic("sketch") }
func (l *Lists) TCGplayer(ctx context.Context) ([]Product, error) { panic("sketch") }
func KeyOfName(name string) NameKey                               { panic("sketch") }
func KeyOfNumber(number string) NumberKey                         { panic("sketch") }
