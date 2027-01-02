package main

import (
	"encoding/json"
	"os"
	"testing"
)

func TestSets(t *testing.T) {
	const folder = "../out/tcgdex/"
	all := sources("", folder+"sources.jsonl")
	for _, lang := range []string{"en", "ja"} {
		b, err := os.ReadFile(folder + "sets-" + lang + ".json")
		if err != nil {
			t.Skip(err)
		}
		var theirs []json.RawMessage
		if err := json.Unmarshal(b, &theirs); err != nil {
			t.Fatal(err)
		}
		ours, cards, err := sets(all, lang)
		if err != nil {
			t.Fatal(err)
		}
		same := 0
		for _, raw := range theirs {
			var id struct{ ID, Serie string }
			if err := json.Unmarshal(raw, &id); err != nil {
				t.Fatal(err)
			}
			if ours[id.Serie+"/"+id.ID] == string(raw) {
				same++
			} else {
				t.Errorf("%s differs: ours %.200s theirs %.200s", id.ID, ours[id.Serie+"/"+id.ID], raw)
			}
		}
		t.Logf("%s: %d of %d sets the same, byte for byte, %d cards; we have %d sets", lang, same, len(theirs), cards, len(ours))
	}
}
