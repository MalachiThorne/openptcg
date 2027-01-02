// Package tcgplayer reads whole cards from TCGplayer's list, for the few sets that TCGdex lacks.
package tcgplayer

import (
	"context"

	"experiments/shapes/internal/cardtools/convert"
	"experiments/shapes/internal/cardtools/shops"
	"experiments/shapes/internal/jsonvalue"
)

func Set(ctx context.Context, lists *shops.Lists, id string, learned *convert.Learned) ([]jsonvalue.Value, error) {
	panic("sketch")
}
