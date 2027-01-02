// Package tcgdex reads TCGdex's card files. They are written in TypeScript, and never run.
package tcgdex

import (
	"io/fs"

	"experiments/shapes/internal/jsonvalue"
)

// Source is one file that was read and checked. Only Parse makes one.
type Source struct{ data jsonvalue.Value }

// Parse accepts imports, one const with plain data and an export. Anything else is an error with its file and line.
func Parse(file string, text []byte) (Source, error) { panic("sketch") }

type Language string

const (
	English  Language = "en"
	Japanese Language = "ja"
)

type Card struct {
	Number string
	Name   string
	Source Source
}

type Set struct {
	ID, Series, SeriesName, Name, ReleaseDate, Code string
	Official                                        int
	Group                                           int // at TCGplayer, 0 if unknown
	Cards                                           []Card
}

// Load returns the sets in an order that does not depend on the operating system.
func Load(clone fs.FS, language Language) ([]Set, error) { panic("sketch") }
