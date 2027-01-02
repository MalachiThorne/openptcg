package text

import (
	"bytes"
	"encoding/json"
	"slices"
	"strings"
	"testing"
)

// A new card can bring a character whose place has changed since 2013. Then this test names it, and sortable is the place to repair it.
func TestOrderOfEveryField(t *testing.T) {
	t.Parallel()
	fields, different := 0, 0
	for line := range bytes.Lines(fromNode(t, "order", "fields")) {
		var parts []json.RawMessage
		var field string
		if err := json.Unmarshal(line, &parts); err != nil {
			t.Fatal(err)
		}
		if err := json.Unmarshal(parts[0], &field); err != nil {
			t.Fatal(err)
		}
		fields++
		var before string
		for i, part := range parts[1:] {
			var equal []string
			if err := json.Unmarshal(part, &equal); err != nil {
				t.Fatal(err)
			}
			for j, value := range equal {
				got, want := 0, 0
				if i+j > 0 {
					got = strings.Compare(string(Folded{before}.Key()), string(Folded{value}.Key()))
				}
				if i > 0 && j == 0 {
					want = -1
				}
				if got != want {
					if different++; different <= 20 {
						t.Errorf("%s: %q and %q compare as %d, and in Node as %d", field, before, value, got, want)
					}
				}
				before = value
			}
		}
	}
	// The 77 that cards have, all texts together, and what is made up. A new kind of card can bring more.
	if fields < 79 {
		t.Errorf("only %d fields", fields)
	}
	t.Logf("%d fields, %d neighbours different", fields, different)
}

// The limit is what Node needs on the same day: node scripts/golden/order.ts speed
func BenchmarkSortAllNames(b *testing.B) {
	var names []Folded
	for line := range bytes.Lines(fromNode(b, "order", "names")) {
		names = append(names, Folded{strings.TrimSuffix(string(line), "\n")})
	}
	type entry struct {
		key  Key
		name Folded
	}
	sorted := make([]entry, len(names))
	b.ReportAllocs()
	for b.Loop() {
		for i, key := range Keys(names) {
			sorted[i] = entry{key, names[i]}
		}
		slices.SortStableFunc(sorted, func(a, b entry) int { return strings.Compare(string(a.key), string(b.key)) })
	}
}
