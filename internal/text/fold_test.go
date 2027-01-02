package text

import (
	"strings"
	"testing"
)

// IsPartOf has to find the same as a search in the folded text, for every character. From U+3100 on, IsPartOf leaves all of them to Fold.
func TestIsPartOf(t *testing.T) {
	t.Parallel()
	parts := []Folded{{}, Fold("e"), Fold("eb"), Fold("ab"), Fold("'"), Fold("ガ"), Fold("i"), Fold("ß"), Fold("σ")}
	check := func(whole string) {
		folded := Fold(whole)
		for _, part := range append(parts, folded) {
			if got, want := part.IsPartOf(whole), strings.Contains(folded.String(), part.String()); got != want {
				t.Errorf("%q in %q: %v, not %v", part, whole, got, want)
			}
		}
	}
	for c := range rune(0x3100) {
		check("A" + string(c) + "B")
	}
	for _, whole := range []string{"", "É", "é", "é\u0301", "e\u0301b", "’", "‘a’", "カ\u3099", strings.Repeat("Pokémon’s Attack ", 100), strings.Repeat("a", 512) + "b", "\xc3", "é\xff"} {
		check(whole)
	}
}
