// Package match decides which shop product a card is. A doubtful card gets no link.
package match

import (
	"experiments/shapes/internal/cards"
	"experiments/shapes/internal/cardtools/shops"
	"experiments/shapes/internal/cardtools/tcgdex"
)

func Links(catalog *cards.Catalog, sets []tcgdex.Set, products []shops.Product) map[cards.ID]cards.Link {
	panic("sketch")
}
