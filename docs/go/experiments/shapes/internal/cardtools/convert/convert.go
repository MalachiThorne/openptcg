// Package convert turns TCGdex's cards into ours.
package convert

import (
	"experiments/shapes/internal/cardtools/tcgdex"
	"experiments/shapes/internal/jsonvalue"
)

// Learned is what other prints of a card tell us. It is filled in the order of reading.
type Learned struct{}

func Learn(known []jsonvalue.Value) *Learned { panic("sketch") }

func English(card tcgdex.Card, set *tcgdex.Set, learned *Learned) (jsonvalue.Value, error) {
	panic("sketch")
}
func Japanese(card tcgdex.Card, set *tcgdex.Set, learned *Learned) (jsonvalue.Value, error) {
	panic("sketch")
}
