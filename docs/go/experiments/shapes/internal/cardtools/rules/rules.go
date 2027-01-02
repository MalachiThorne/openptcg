// Package rules reads rules/sets.json, the decisions about single sets.
package rules

import "io/fs"

type Sets struct {
	OurID    map[string]string // by TCGdex's ID
	Skip     map[string]string // the reason, by TCGdex's ID
	Official map[string]int
}

// Read explains a mistake in plain words, with the name of the entry.
func Read(repository fs.FS) (Sets, error) { panic("sketch") }
