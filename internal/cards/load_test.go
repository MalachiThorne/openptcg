package cards

import (
	"errors"
	"io/fs"
	"maps"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"testing/fstest"

	"github.com/malachithorne/openptcg/internal/config"
	"github.com/malachithorne/openptcg/internal/jsonvalue"
)

// repository has every file that has to be there, and those of the test.
func repository(files map[string]string) fs.FS {
	all := map[string]string{"mapping/links.json": "{}", "mapping/facts.json": "{}", "mapping/pictures.json": "{}", "rules/standard.json": `{"marks":["H"]}`}
	maps.Copy(all, files)
	repository := fstest.MapFS{}
	for name, content := range all {
		repository[name] = &fstest.MapFile{Data: []byte(content)}
	}
	return repository
}

const setA = `{"id":"a","name":"Set A","total":1,"legalities":{"unlimited":"Legal"},"releaseDate":"2001/01/01"}`

// cardA is a card of set A. What is given comes behind its name.
func cardA(number, more string) string {
	return `{"id":"a-` + number + `","name":"Card ` + number + `"` + more + `,"supertype":"Pokémon","number":"` + number + `"}`
}
func file(sets, cards string) string { return `{"sets":[` + sets + `],"cards":{` + cards + `}}` }

func load(t *testing.T, base string, files map[string]string, images config.Images) (*Catalog, error) {
	t.Helper()
	dir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, "base.json"), []byte(base), 0o600); err != nil {
		t.Fatal(err)
	}
	return LoadEnglish(repository(files), dir, images)
}

func loaded(t *testing.T, base string, files map[string]string, images config.Images) *Catalog {
	t.Helper()
	c, err := load(t, base, files, images)
	if err != nil {
		t.Fatal(err)
	}
	return c
}

func cardOf(t *testing.T, c *Catalog, id ID) jsonvalue.Value {
	t.Helper()
	at, ok := c.CardAt(id)
	if !ok {
		t.Fatalf("there is no card %s", id)
	}
	return c.Cards().At(at)
}

func check(t *testing.T, what string, got jsonvalue.Value, want string) {
	t.Helper()
	if written := string(got.Append(nil)); written != want {
		t.Errorf("%s is %s, not %s", what, written, want)
	}
}

func TestLaterFilesWinCardByCard(t *testing.T) {
	c := loaded(t, file(setA, `"a":[`+cardA("1", `,"artist":"base","hp":"10"`)+`,`+cardA("2", `,"artist":"base"`)+`,`+cardA("3", `,"artist":"base"`)+`]`), map[string]string{
		"imported/x.json": file("", `"a":[`+cardA("1", `,"artist":"imported"`)+`,`+cardA("2", `,"artist":"imported"`)+`]`),
		"extra/b.json":    file("", `"a":[`+cardA("1", `,"artist":"extra"`)+`]`),
	}, config.OriginalImages)
	check(t, "the artist of a card in three files", cardOf(t, c, "a-1").Get("artist"), `"extra"`)
	check(t, "a field that only the first of them has", cardOf(t, c, "a-1").Get("hp"), "")
	check(t, "the artist of a card in two files", cardOf(t, c, "a-2").Get("artist"), `"imported"`)
	check(t, "the artist of a card in one file", cardOf(t, c, "a-3").Get("artist"), `"base"`)
	if n := c.Cards().Len(); n != 3 {
		t.Errorf("there are %d cards, not 3", n)
	}
	check(t, "the total of a set that said 1", c.Sets().At(0).Get("total"), "3")
	check(t, "the total within a card", cardOf(t, c, "a-1").Get("set").Get("total"), "3")
}

func TestCorrections(t *testing.T) {
	c := loaded(t, file(setA, `"a":[`+cardA("1", `,"artist":"base","hp":"10","level":null`)+`,`+cardA("2", "")+`]`), map[string]string{
		"mapping/facts.json":    `{"a-1":{"artist":"facts","rarity":"Rare","hp":"20"}}`,
		"mapping/pictures.json": `{"a-1":{"rarity":"Common"}}`,
		"corrections/a.json":    `{"a-1":{"artist":"by hand","hp":null,"flavorText":null},"a-gone":{"hp":"10"},"a-2":null}`,
		"corrections/b.json":    `{"a-1":{"artist":"by hand, later"}}`,
	}, config.OriginalImages)
	check(t, "the corrected card", cardOf(t, c, "a-1").With("set", jsonvalue.Value{}), `{"id":"a-1","name":"Card 1","supertype":"Pokémon","number":"1","artist":"by hand, later","rarity":"Common","legalities":{"unlimited":"Legal"}}`)
}

func TestLinks(t *testing.T) {
	c := loaded(t, file(setA, `"a":[`+cardA("1", "")+`,`+cardA("2", "")+`,`+cardA("3", "")+`]`), map[string]string{
		"mapping/links.json":    `{"a-1":{"img":"x","tp":1,"cm":2,"reverse":1},"a-2":{"tp":3,"cm":4}}`,
		"extra/a.json":          `{"sets":[],"cards":{},"links":{"a-1":{"tp":10}}}`,
		"corrections/a.json":    `{"a-2":{"tcgplayerProduct":null,"cardmarketProduct":40}}`,
		"mapping/pictures.json": `{"a-3":{"cardmarketProduct":5}}`,
	}, config.OriginalImages)
	for id, want := range map[ID]Link{"a-1": {10, 2, true}, "a-2": {0, 40, false}, "a-3": {0, 5, false}, "a-4": {}} {
		if got := c.Link(id); got != want {
			t.Errorf("%s has the link %v, not %v", id, got, want)
		}
	}
	// The source is not ours, and nobody there knows our links.
	c = loaded(t, `{"sets":[`+setA+`],"cards":{},"links":{"a-1":{"tp":1}}}`, nil, config.OriginalImages)
	if got := c.Link("a-1"); got != (Link{}) {
		t.Errorf("the source cards have brought the link %v", got)
	}
}

func TestAProductNumberIsNoFieldOfACard(t *testing.T) {
	c := loaded(t, file(setA, `"a":[`+cardA("2", "")+`]`), map[string]string{"corrections/a.json": `{"a-2":{"cardmarketProduct":40}}`}, config.OriginalImages)
	check(t, "a product number", cardOf(t, c, "a-2").Get("cardmarketProduct"), "")
}

func TestPictures(t *testing.T) {
	base := file(setA, `"a":[`+cardA("1", `,"images":{"small":"s"}`)+`,`+cardA("2", `,"images":{"small":"s"}`)+`,`+cardA("3", `,"images":{"small":"s"}`)+`,`+cardA("4", "")+`]`)
	files := map[string]string{
		// It says nothing about the picture, so the one in links.json stays.
		"extra/a.json":          `{"sets":[],"cards":{},"links":{"a-1":{"tp":1}}}`,
		"mapping/links.json":    `{"a-1":{"img":"set/1"},"a-2":{"img":"set/2"},"a-4":{"img":"set/4"}}`,
		"mapping/pictures.json": `{"a-2":{"images":{"small":"chosen"}}}`,
		"corrections/a.json":    `{"a-1":{"images":null}}`,
	}
	for images, want := range map[config.Images]map[ID]string{
		config.OriginalImages: {"a-1": "", "a-2": `{"small":"chosen"}`, "a-3": `{"small":"s"}`, "a-4": ""},
		config.TCGdexImages: {
			"a-1": `{"small":"https://assets.tcgdex.net/en/set/1/low.png","large":"https://assets.tcgdex.net/en/set/1/high.png"}`,
			"a-2": `{"small":"chosen"}`, "a-3": `{"small":"s"}`,
			"a-4": `{"small":"https://assets.tcgdex.net/en/set/4/low.png","large":"https://assets.tcgdex.net/en/set/4/high.png"}`,
		},
	} {
		c := loaded(t, base, files, images)
		for id, picture := range want {
			check(t, string(images)+" "+string(id), cardOf(t, c, id).Get("images"), picture)
		}
	}
}

func TestWhatASourceCardLeavesOut(t *testing.T) {
	c := loaded(t, file(`{"id":"a","name":"Set A","total":5,"printedTotal":null,"legalities":{"standard":"Legal","expanded":"Legal"},"releaseDate":"2001/01/01"},{"id":"mfb","name":"At home","printedTotal":1,"total":2,"legalities":{"unlimited":"Legal"},"releaseDate":"2000/01/01"}`,
		`"a":[`+cardA("1", `,"attacks":[{"name":"One","damage":null,"more":1},{"cost":["Fire"],"text":"T","damage":"10"}],"unknown":1,"level":null,"legalities":null`)+`,`+cardA("2", `,"attacks":null,"legalities":{"standard":"Legal","unlimited":"Legal"}`)+`],"mfb":[{"id":"mfb-1","name":"N","supertype":"Energy","number":"1","legalities":{"unlimited":"Legal"}}]`),
		nil, config.OriginalImages)
	check(t, "the set", c.Sets().At(1), `{"id":"a","name":"Set A","total":5,"printedTotal":5,"legalities":{"expanded":"Legal"},"releaseDate":"2001/01/01"}`)
	check(t, "attacks", cardOf(t, c, "a-1").Get("attacks"), `[{"name":"One","damage":"","more":1,"cost":[],"text":""},{"cost":["Fire"],"text":"T","damage":"10"}]`)
	check(t, "a field that no app knows", cardOf(t, c, "a-1").Get("unknown"), "")
	check(t, "null in a card that nobody corrects", cardOf(t, c, "a-1").Get("level"), "null")
	check(t, "legalities from the set", cardOf(t, c, "a-1").Get("legalities"), `{"expanded":"Legal"}`)
	check(t, "attacks that are null", cardOf(t, c, "a-2").Get("attacks"), "")
	check(t, "legalities of its own", cardOf(t, c, "a-2").Get("legalities"), `{"unlimited":"Legal"}`)
	check(t, "a set for play at home", c.Sets().At(0), `{"id":"mfb","name":"At home","printedTotal":1,"total":2,"legalities":{},"releaseDate":"2000/01/01"}`)
	check(t, "a card for play at home", cardOf(t, c, "mfb-1").Get("legalities"), "{}")
}

func TestTheUsualOrder(t *testing.T) {
	cards := func(set string, numbers ...string) string {
		var all []string
		for _, n := range numbers {
			all = append(all, `{"id":"`+set+`-`+n+`","name":"N","supertype":"Energy","number":"`+n+`"}`)
		}
		return `"` + set + `":[` + strings.Join(all, ",") + `]`
	}
	set := func(id, date string) string {
		return `{"id":"` + id + `","name":"N","total":9,"legalities":{},"releaseDate":"` + date + `"}`
	}
	c := loaded(t, file(set("new", "2020/01/01")+`,`+set("old", "1999/01/09")+`,`+set("same", "2020/01/01"),
		cards("new", "10", "TG9b", "?", "9", "H9")+`,`+cards("same", "9")+`,`+cards("old", "9", "!", "99999999999999999999", "010")), nil, config.OriginalImages)
	var sets, all []string
	for _, set := range c.Sets().All() {
		sets = append(sets, string(idOf(set)))
	}
	for at, card := range c.Cards().All() {
		id := idOf(card)
		all = append(all, string(id))
		if place, ok := c.CardAt(id); !ok || place != at {
			t.Errorf("CardAt(%s) is %d, not %d", id, place, at)
		}
	}
	if got, want := strings.Join(sets, " "), "old new same"; got != want {
		t.Errorf("sets: %s, not %s", got, want)
	}
	if got, want := strings.Join(all, " "), "old-9 new-9 new-H9 new-TG9b same-9 old-010 new-10 old-! new-? old-99999999999999999999"; got != want {
		t.Errorf("cards: %s, not %s", got, want)
	}
	if at, ok := c.SetAt("new"); at != 1 || !ok {
		t.Errorf("SetAt(new) is %d", at)
	}
	if _, ok := c.CardAt("old"); ok {
		t.Error("there is a card with the ID of a set")
	}
}

// scripts/sync.ts writes cards without their set when extra/ describes it.
func TestSetsOfOneDayAreInTheOrderInWhichTheyAreDescribed(t *testing.T) {
	set := func(id string) string {
		return `{"id":"` + id + `","name":"N","total":1,"legalities":{},"releaseDate":"2020/01/01"}`
	}
	card := func(id string) string {
		return `"` + id + `":[{"id":"` + id + `-1","name":"N","supertype":"Energy","number":"1"}]`
	}
	c := loaded(t, file("", ""), map[string]string{
		"imported/aaa.json": file("", card("zzz")),
		"extra/zz.json":     file(set("yyy")+`,`+set("zzz"), card("yyy")),
	}, config.OriginalImages)
	for place, id := range []ID{"yyy", "zzz"} {
		if got := idOf(c.Sets().At(place)); got != id {
			t.Errorf("set %d is %s, not %s", place, got, id)
		}
		if got := idOf(c.Cards().At(place)); got != id+"-1" {
			t.Errorf("card %d is %s, not %s-1", place, got, id)
		}
	}
}

// Many requests read one catalog at once. With -race, as on GitHub, this fails when reading changes anything.
func TestManyReadOneCatalog(t *testing.T) {
	c := loaded(t, file(setA, `"a":[`+cardA("1", `,"attacks":[{"name":"One"}]`)+`,`+cardA("2", "")+`]`), map[string]string{"mapping/links.json": `{"a-1":{"tp":1}}`}, config.OriginalImages)
	want := strings.Join(linesOf(c), "\n")
	var readers sync.WaitGroup
	for range 50 {
		readers.Go(func() {
			for range 20 {
				if got := strings.Join(linesOf(c), "\n"); got != want {
					t.Errorf("one reader sees another catalog:\n%s", got)
				}
				at, _ := c.CardAt("a-1")
				set, _ := c.SetAt("a")
				priced := []jsonvalue.Value{c.Cards().At(0), c.Cards().At(1)}
				priced[at] = priced[at].With("price", jsonvalue.Number(1))
				if other := c.WithCards(priced); c.Link("a-1").TCGplayer != 1 || other.Cards().Len() != 2 || idOf(c.Sets().At(set)) != "a" {
					t.Error("one reader finds other things")
				}
			}
		})
	}
	readers.Wait()
}

// Whoever reads the error has to know in which file to look.
func TestABrokenFileStopsTheStart(t *testing.T) {
	base := file(setA, `"a":[`+cardA("1", "")+`]`)
	for what, broken := range map[string]struct{ file, content, want string }{
		"no JSON":                      {"corrections/a.json", "{\n\"a-1\": {\"hp\": \"10\",}\n}", "corrections/a.json, line 2"},
		"empty":                        {"corrections/a.json", "", "corrections/a.json"},
		"a list":                       {"corrections/a.json", "[]", "corrections/a.json: not an object"},
		"a correction that is a text":  {"corrections/a.json", `{"a-1":"hp"}`, `corrections/a.json: the correction of card "a-1" is not an object`},
		"no name left":                 {"corrections/a.json", `{"a-1":{"name":null}}`, `corrections/a.json: after the correction of card "a-1": card "a-1": "name" has to be a text`},
		"another ID":                   {"corrections/a.json", `{"a-1":{"id":"a-2"}}`, `corrections/a.json: card "a-1" cannot get another ID`},
		"a product that is a text":     {"corrections/a.json", `{"a-1":{"tcgplayerProduct":"5"}}`, `corrections/a.json: card "a-1": "tcgplayerProduct" has to be the number of a product`},
		"half a product":               {"corrections/a.json", `{"a-1":{"cardmarketProduct":1.5}}`, `corrections/a.json: card "a-1": "cardmarketProduct" has to be`},
		"attacks that are a text":      {"corrections/a.json", `{"a-1":{"attacks":"Tackle"}}`, `"attacks" has to be a list`},
		"an attack that is a text":     {"corrections/a.json", `{"a-1":{"attacks":["Tackle"]}}`, "every attack has to be an object"},
		"legalities that are a list":   {"corrections/a.json", `{"a-1":{"legalities":[]}}`, `"legalities" has to be an object`},
		"facts":                        {"mapping/facts.json", "{", "mapping/facts.json"},
		"pictures":                     {"mapping/pictures.json", "{", "mapping/pictures.json"},
		"links":                        {"mapping/links.json", `{"a-1":5}`, `mapping/links.json: the link of card "a-1" is not an object`},
		"links that came with cards":   {"extra/a.json", `{"sets":[],"cards":{},"links":{"a-1":{"cm":-1}}}`, `extra/a.json: card "a-1": "cm"`},
		"marks that are missing":       {"rules/standard.json", "{}", `rules/standard.json: "marks" has to be a list of capital letters`},
		"no mark":                      {"rules/standard.json", `{"marks":[]}`, `rules/standard.json: "marks"`},
		"a small mark":                 {"rules/standard.json", `{"marks":["H","i"]}`, `rules/standard.json: "marks"`},
		"two marks in one":             {"rules/standard.json", `{"marks":["HI"]}`, `rules/standard.json: "marks"`},
		"links that are a list":        {"extra/a.json", `{"sets":[],"cards":{},"links":[]}`, `extra/a.json: "links" has to be an object`},
		"cards without sets":           {"imported/a.json", `{"cards":{}}`, `imported/a.json: it needs a list "sets"`},
		"sets without cards":           {"imported/a.json", `{"sets":[]}`, `imported/a.json: it needs a list "sets" and an object "cards"`},
		"a set without a name":         {"imported/a.json", file(`{"id":"b","releaseDate":"2001/01/01","total":1,"legalities":{}}`, ""), `imported/a.json: set "b": "name"`},
		"a folder that cannot be read": {"corrections", "a file", "corrections"},
		"cards that are no list":       {"imported/a.json", file("", `"a":{}`), `imported/a.json: the cards of set "a" are not a list`},
		"a card without a number":      {"imported/a.json", file("", `"a":[{"id":"a-9","name":"N","supertype":"Energy"}]`), `imported/a.json: card "a-9": "number"`},
		"a set without a total":        {"imported/a.json", file(`{"id":"b","name":"B","releaseDate":"2001/01/01","legalities":{}}`, ""), `imported/a.json: set "b": "total"`},
		"a set without legalities":     {"imported/a.json", file(`{"id":"b","name":"B","releaseDate":"2001/01/01","total":1}`, ""), `imported/a.json: set "b": "legalities"`},
		"cards of a set nobody knows":  {"imported/a.json", file("", `"b":[{"id":"b-1","name":"N","supertype":"Energy","number":"1"}]`), `imported/a.json: there are cards of set "b"`},
		"a card that is in two sets":   {"imported/a.json", file(`{"id":"b","name":"B","releaseDate":"2001/01/01","total":1,"legalities":{}}`, `"b":[`+cardA("1", "")+`]`), `imported/a.json: card "a-1" is in set "a" and in set "b"`},
	} {
		if _, err := load(t, base, map[string]string{broken.file: broken.content}, config.OriginalImages); err == nil || !strings.Contains(err.Error(), broken.want) {
			t.Errorf("%s: the error is %v, without %s", what, err, broken.want)
		}
	}
	if _, err := load(t, "{", nil, config.OriginalImages); err == nil || !strings.Contains(err.Error(), "base.json, line 1") {
		t.Errorf("broken source cards: %v", err)
	}
	if _, err := LoadJapanese(repository(map[string]string{"imported/ja/a_ja.json": "{"})); err == nil || !strings.Contains(err.Error(), "imported/ja/a_ja.json") {
		t.Errorf("a broken Japanese file: %v", err)
	}
}

func TestMissingFiles(t *testing.T) {
	if _, err := LoadEnglish(repository(nil), t.TempDir(), config.OriginalImages); !errors.Is(err, fs.ErrNotExist) || !strings.Contains(err.Error(), `run "npm run data" first`) {
		t.Errorf("without source cards: %v", err)
	}
	// A missing folder is empty, but a missing file is a mistake.
	dir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, "base.json"), []byte(file("", "")), 0o600); err != nil {
		t.Fatal(err)
	}
	if _, err := LoadEnglish(fstest.MapFS{}, dir, config.OriginalImages); err == nil || !strings.Contains(err.Error(), "mapping/links.json") {
		t.Errorf("without links: %v", err)
	}
	if c, err := LoadJapanese(fstest.MapFS{}); err != nil || c.Cards().Len() != 0 {
		t.Errorf("without Japanese cards: %v", err)
	}
}

func TestFilesThatAreNoCardsAreLeftAlone(t *testing.T) {
	c, err := LoadJapanese(repository(map[string]string{
		"imported/ja/notes.txt": "{", "imported/en.json": "{",
		"imported/ja/a.json": file(setA, `"a":[`+cardA("1", "")+`]`),
	}))
	if err != nil || c.Cards().Len() != 1 {
		t.Errorf("%v", err)
	}
}

func TestNobodyCanChangeACatalog(t *testing.T) {
	c := loaded(t, file(setA, `"a":[`+cardA("1", "")+`,`+cardA("2", "")+`]`), nil, config.OriginalImages)
	before := strings.Join(linesOf(c), "\n")
	priced := []jsonvalue.Value{c.Cards().At(0).With("price", jsonvalue.Number(1)), c.Cards().At(1)}
	other := c.WithCards(priced)
	priced[1] = jsonvalue.Null()
	check(t, "a price in the new catalog", cardOf(t, other, "a-1").Get("price"), "1")
	check(t, "a card after its list was changed", cardOf(t, other, "a-2").Get("name"), `"Card 2"`)
	if after := strings.Join(linesOf(c), "\n"); after != before {
		t.Errorf("the old catalog has changed:\n%s", after)
	}
	for what, cards := range map[string][]jsonvalue.Value{"one card less": {c.Cards().At(0)}, "two cards that changed places": {c.Cards().At(1), c.Cards().At(0)}} {
		func() {
			defer func() {
				if recover() == nil {
					t.Errorf("WithCards takes %s", what)
				}
			}()
			c.WithCards(cards)
		}()
	}
}
