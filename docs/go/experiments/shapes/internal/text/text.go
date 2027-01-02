// Package text treats letters, words and typed numbers as JavaScript does.
package text

// Folded is text without accents and capitals. Only Fold makes it, so nobody compares folded with raw text.
type Folded struct{ s string }

// Key puts texts in today's order when its bytes are compared.
type Key string

func Fold(s string) Folded                  { panic("sketch") }
func (f Folded) String() string             { panic("sketch") }
func (f Folded) Words() []string            { panic("sketch") }
func (f Folded) IsPartOf(whole string) bool { panic("sketch") }
func (f Folded) Key() Key                   { panic("sketch") }

// Keys is for a list, and much faster than Key for each of them.
func Keys(list []Folded) []Key { panic("sketch") }

func JSNumber(typed string) float64 { panic("sketch") }
func TrimSpace(typed string) string { panic("sketch") }
func IsSpace(c rune) bool           { panic("sketch") }
