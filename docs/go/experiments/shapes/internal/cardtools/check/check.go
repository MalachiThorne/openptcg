// Package check explains mistakes in corrections and cards in plain words.
package check

import (
	"io/fs"

	"experiments/shapes/internal/cards"
)

type Mistake struct {
	File string
	Card cards.ID // empty when the whole file is wrong
	Says string   // for somebody who has never programmed
}

func Corrections(repository fs.FS, known *cards.Catalog) []Mistake { panic("sketch") }
func Cards(catalog *cards.Catalog) []Mistake                       { panic("sketch") }
