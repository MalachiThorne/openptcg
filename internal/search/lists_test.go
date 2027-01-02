package search

import (
	"context"
	"errors"
	"maps"
	"os"
	"runtime"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"
	"unicode/utf16"

	"github.com/malachithorne/openptcg"
	"github.com/malachithorne/openptcg/internal/cards"
	"github.com/malachithorne/openptcg/internal/jsonvalue"
)

// What a value fits does not depend on whether it stands in a list, where everything about it is known already.
func TestWhatAValueFits(t *testing.T) {
	const yes, no, badDate = "yes", "no", "bad date"
	for _, c := range []struct{ value, search, want string }{
		// Words, in a row and whole.
		{`"Dark Charizard ex"`, `x:charizard`, yes},
		{`"Dark Charizard ex"`, `x:"charizard ex"`, yes},
		{`"Dark Charizard ex"`, `x:"dark ex"`, no},
		{`"Dark Charizard ex"`, `x:char`, no},
		{`"Dark Charizard ex"`, `x:"ex x"`, no},
		{`"Pokémon"`, `x:POKEMON`, yes},
		{`"Farfetch’d"`, `x:"farfetch'd"`, yes},
		// A hyphen belongs to the name.
		{`"Venusaur-EX"`, `x:venusaur-ex`, yes},
		{`"Venusaur ex"`, `x:venusaur-ex`, no},
		{`"Venusaur-EX"`, `x:"venusaur ex"`, yes},
		// Without letters and digits the whole value counts.
		{`"!"`, `x:"!"`, yes},
		{`"Mew!"`, `x:"!"`, no},
		{`""`, `x:""`, yes},
		// The whole value.
		{`"Mew ex"`, `!x:mew`, no},
		{`"Mew"`, `!x:mew`, yes},
		{`"Mew"`, `!x:m?w`, yes},
		{`"Mew ex"`, `!x:m?w`, no},
		// A wildcard fits the whole value or one of its words.
		{`"Dark Charizard"`, `x:char*`, yes},
		{`"Dark Charizard"`, `x:*rk*iz*d`, yes},
		{`"Mew"`, `x:mew**`, yes},
		{`"Dark Charizard"`, `x:d*z`, no},
		{`"Dark Charizard"`, `x:cha?`, no},
		{`"aab"`, `x:*ab`, yes},
		{`"a.c"`, `x:"a.?"`, yes},
		{`"abc"`, `x:"a.?"`, no},
		// An emoji is two characters, as in JavaScript.
		{`"😀"`, `x:"??"`, yes},
		{`"😀"`, `x:"?"`, no},
		// Japanese words end where the script changes.
		{`"ロケット団のミュウツーex"`, `x:ミュウツー`, yes},
		{`"ロケット団のミュウツーex"`, `x:ミュウ`, no},
		{`"ハ"`, `x:バ`, no},
		// Numbers, also as text.
		{`100`, `x:100`, yes},
		{`100`, `x:100.0`, no},
		{`true`, `x:true`, yes},
		{`"100"`, `x:[100 TO 200]`, yes},
		{`"100"`, `x:{100 TO 200}`, no},
		{`200`, `x:[100 TO 200}`, no},
		{`150`, `x:{100 TO 200}`, yes},
		{`"90"`, `x:<100`, yes},
		{`"100"`, `x:<100`, no},
		{`"100"`, `x:<=100`, yes},
		{`"100"`, `x:>=1e2`, yes},
		{`"1.5"`, `x:>1`, yes},
		{`"100+"`, `x:>1`, no},
		// JavaScript reads these as numbers, but no card means one by them.
		{`"0x10"`, `x:>1`, no},
		{`""`, `x:<1`, no},
		{`true`, `x:[0 TO 2]`, no},
		{`".5"`, `x:<1`, no},
		{`"anything"`, `x:[* TO *]`, yes},
		// Other ends are compared as text.
		{`"Mew"`, `x:[abra TO pikachu]`, yes},
		{`"Zubat"`, `x:[abra TO pikachu]`, no},
		{`"abra"`, `x:{abra TO pikachu]`, no},
		{`15`, `x:[abra TO pikachu]`, no},
		{`"ﬁ"`, `x:>"😀"`, yes},
		// Of a date, only as much counts as the end has.
		{`"2020/08/14"`, `x:[2020 TO 2020]`, yes},
		{`"2020/08/14"`, `x:>2020`, no},
		{`"2021/01/01"`, `x:>2020`, yes},
		{`"2020/08/14"`, `x:<=2020/08`, yes},
		{`"2020/08/14"`, `x:[2020/08/14 TO 2020]`, yes},
		{`"2020/08/14"`, `x:<2020-08-14`, no},
		{`"2020/08/14 09:35:00"`, `x:>="2020/08/14 09:36"`, no},
		{`"2020/08/14 09:35:00"`, `x:>=2020-08-14t09:35`, yes},
		{`"2020/08/14 09:35:00"`, `x:>=2020-08-14t09:36`, no},
		{`"2020/08/14"`, `x:[* TO *]`, yes},
		// A wrong date in a field that is not named like a date, which Parse would refuse, is noticed only when it meets one.
		{`"2020/08/14"`, `x:>yesterday`, badDate},
		{`"Mew"`, `x:<yesterday`, yes},
	} {
		q, err := Parse(c.search)
		if err != nil {
			t.Fatalf("%s: %v", c.search, err)
		}
		json := parsed(t, c.value)
		known := read(json)
		for what, v := range map[string]*value{"in a list": &known, "on a card": {json: json}} {
			got := no
			if ok, err := testOf(q.root.(field).match).passes(v); errors.Is(err, errBadDate) {
				got = badDate
			} else if err != nil {
				t.Fatal(err)
			} else if ok {
				got = yes
			}
			if got != c.want {
				t.Errorf("%s for the value %s %s: %s, not %s", c.search, c.value, what, got, c.want)
			}
		}
	}
}

func parsed(t testing.TB, text string) jsonvalue.Value {
	t.Helper()
	v, err := jsonvalue.NewReader().Parse("a test", []byte(text))
	if err != nil {
		t.Fatal(err)
	}
	return v
}

func TestEverythingAtAPath(t *testing.T) {
	card := parsed(t, `{"hp":"60","gone":null,"types":["Fire",["Water"],null],"attacks":[{"name":"A","cost":[]},{"name":"B","cost":["Fire"]}],"set":{"id":"a","more":{"deep":1}},"empty":{},"":"nameless"}`)
	for path, want := range map[string]string{
		"hp": `"60"`, "gone": ``, "nobody": ``, "hp.x": ``, "types": `"Fire" "Water"`, "types.0": ``, "attacks.name": `"A" "B"`, "attacks.cost": `"Fire"`,
		"attacks": `"A" "B" "Fire"`, "set": `"a" 1`, "set.more.deep": `1`, "set.id.x": ``, "empty": ``, "": `"nameless"`,
	} {
		var got []string
		walk(card, strings.Split(path, "."), func(v jsonvalue.Value) bool { got = append(got, string(v.Append(nil))); return true })
		if strings.Join(got, " ") != want {
			t.Errorf("%q has %s, not %s", path, got, want)
		}
	}
	asked := 0
	walk(card, []string{"attacks"}, func(jsonvalue.Value) bool { asked++; return false })
	if asked != 1 {
		t.Errorf("walk went on %d times after it was told to stop", asked-1)
	}
}

// The cases of test/lookup.test.ts: the word lists only save time.
func TestWordListsOnlySaveTime(t *testing.T) {
	all := placesOf(t)
	for path, searches := range map[string][]string{
		"/v2/cards": {
			`name:charizard`, `name:"charizard ex"`, `name:charizard-ex`, `!name:"Mr. Mime"`, `!name:mew`, `name:"Farfetch’d"`, `name:pokemon`, `name:char*`, `!name:char*`, `name:"!"`, `name:nobody`,
			`id:base1-4`, `id:base1-4 OR id:swsh4-25 OR id:nothing-1`, `!set.id:sv3`, `set.id:swsh`, `set.series:"sword & shield"`, `types:fire types:water`, `types:(fire OR water) subtypes:mega`,
			`-types:fire name:mew`, `-types:fire`, `types:fire OR hp:300`, `types:fire OR artist:arita`, `types:fire OR -name:mew`, `hp:[300 TO *] types:water`, `number:TG04`, `nationalPokedexNumbers:6`,
			`attacks.name:punch`, `attacks.text:discard name:mew`, `abilities.name:*`, `set:base`, `nothing:x`, `NOT (name:mew OR name:mewtwo) set.id:base1`, `set.releaseDate:>=2024/03 hp:<90`, `attacks:*`,
		},
		"/ja/v2/cards": {`name:ミュウツー`, `name:ロケット団のミュウツーex`, `name:ハ`, `id:SV3_ja-6`, `set.name:黒炎の支配者`, `types:炎`, `name:ピカチュウ OR name:ex`},
	} {
		for _, typed := range searches {
			with, without := all[path], all[path]
			without.lists = nil
			if a, b := with.find(t, typed), without.find(t, typed); !slices.Equal(a, b) {
				t.Errorf("%s finds %d with word lists and %d without", typed, len(a), len(b))
			}
		}
	}
}

// Searches for many cards at once take a shorter way, which must not change what they find.
func TestEitherFindsWhatBothFind(t *testing.T) {
	p := placesOf(t)["/v2/cards"]
	for _, parts := range [][]string{
		{`id:base1-4`, `id:swsh4-25`, `id:nothing-1`, `id:base1-4`}, {`name:"charizard ex"`, `name:"charizard v"`, `name:mew`}, {`types:fire`, `artist:arita`}, {`name:mew`, `id:base1-4`, `name:abra`},
		{`name:mew`, `name:char*`}, {`name:mew`, `name:"!"`}, {`name:mew`, `!name:abra`}, {`name:mew`, `-types:fire`}, {`attacks.text:asleep`, `attacks.text:"flip a coin"`},
	} {
		var want []int
		for _, part := range parts {
			want = append(want, p.find(t, part)...)
		}
		slices.Sort(want)
		want = slices.Compact(want)
		if got := p.find(t, strings.Join(parts, " OR ")); !slices.Equal(got, want) || len(got) == 0 {
			t.Errorf("%v finds %d together and %d one by one", parts, len(got), len(want))
		}
	}
}

func TestTextsStandAsInJavaScript(t *testing.T) {
	texts := []string{"", "a", "ab", "b", "é", "ー", "ｱ", "ﬁ", "\uE000", "\uFFFD", "😀", "😁", "a😀", "aﬁ", "a😀b", "aｱb", "𠀀", "\U0010FFFF"}
	for _, a := range texts {
		for _, b := range texts {
			if got, want := compareAsJS(a, b), slices.Compare(utf16.Encode([]rune(a)), utf16.Encode([]rune(b))); got != want {
				t.Errorf("%q and %q: %d, not %d", a, b, got, want)
			}
		}
	}
}

// reads counts what Find has to look at.
func (p place) reads(t *testing.T, typed string) int {
	t.Helper()
	q, err := Parse(typed)
	if err != nil {
		t.Fatal(err)
	}
	if few, ok := (source{items: p.items, lists: p.lists}).candidates(q.root, &room{p.items.Len()}); ok {
		return len(few)
	}
	return p.items.Len()
}

func TestTheUsualSearchesReadFewCards(t *testing.T) {
	p := placesOf(t)["/v2/cards"]
	for _, typed := range []string{`!name:"Charizard ex"`, `!set.id:"sv3"`, `id:base1-4`, `name:charizard types:fire`, `hp:[300 TO *] name:mew`, `id:base1-4 OR id:swsh4-25`} {
		if n := p.reads(t, typed); n == 0 || n > p.items.Len()/20 {
			t.Errorf("%s reads %d of %d cards", typed, n, p.items.Len())
		}
	}
}

// To join many long lists takes longer than to read all cards. Without a limit, each of these needs about half a second only for that.
func TestJoiningListsGivesUp(t *testing.T) {
	p := placesOf(t)["/v2/cards"]
	for what, typed := range map[string]string{
		"one long list":   `supertype:(pokemon` + strings.Repeat(` OR pokemon`, 1400) + `)`,
		"many short ones": strings.Repeat(`supertype:(pokemon OR pokemon OR pokemon) `, 450),
	} {
		started := time.Now()
		if n := p.reads(t, typed); n != p.items.Len() {
			t.Errorf("%s: lists are joined until %d cards are left", what, n)
		}
		if took := time.Since(started); took > 100*time.Millisecond {
			t.Errorf("%s: joining takes %v", what, took)
		}
	}
}

// Visitors can write hundreds of conditions for one field. Each card is read once for all of them, and each text folded once.
func TestManyConditionsReadACardOnce(t *testing.T) {
	p := placesOf(t)["/v2/cards"]
	s := source{p.items, nil, newSeen()}
	q, err := Parse(strings.Repeat(`-attacks.text:>~~~ `, 300))
	if err != nil {
		t.Fatal(err)
	}
	fits := s.condition(q.root)
	// The first time, the maps grow.
	all := func() {
		for at := range 500 {
			if ok, err := fits(at); !ok || err != nil {
				t.Fatalf("card %d: %v, %v", at, ok, err)
			}
		}
	}
	all()
	if n := testing.AllocsPerRun(3, all); n > 10*500 {
		t.Errorf("300 conditions on 500 cards ask for memory %v times", n)
	}
}

// Every path is read for itself, and everything on a card has hundreds of values. Only different texts may stay, and only as many as there is room for.
func TestASearchKeepsNoMoreThanItsRoom(t *testing.T) {
	p := placesOf(t)["/v2/cards"]
	s := source{p.items, nil, newSeen()}
	s.seen.room = 1 << 20
	var parts []string
	for _, path := range []string{"attacks", "abilities", "images", "flavorText", "nationalPokedexNumbers", "attacks.convertedEnergyCost", "set.total", "set.printedTotal", "weaknesses", "resistances"} {
		parts = append(parts, path+`:"no card says this"`, path+`:<0`)
	}
	q, err := Parse(strings.Join(parts, " OR "))
	if err != nil {
		t.Fatal(err)
	}
	fits := s.condition(q.root)
	kept := func() int {
		var m runtime.MemStats
		runtime.GC()
		runtime.GC()
		runtime.ReadMemStats(&m)
		return int(m.HeapAlloc)
	}
	before := kept()
	for at := range p.items.Len() / 2 {
		if _, err := fits(at); err != nil {
			t.Fatal(err)
		}
	}
	if more := kept() - before; more > 2<<20 {
		t.Errorf("a search with room for 1 MB keeps %d bytes", more)
	}
	runtime.KeepAlive(s)
	runtime.KeepAlive(fits)
}

func TestASearchKeepsLittleText(t *testing.T) {
	p := placesOf(t)["/v2/cards"]
	s := source{p.items, nil, newSeen()}
	s.seen.room = 10_000
	q, err := Parse(`attacks.text:coin`)
	if err != nil {
		t.Fatal(err)
	}
	fits, found := s.condition(q.root), 0
	for at := range p.items.Len() {
		if ok, err := fits(at); err != nil {
			t.Fatal(err)
		} else if ok {
			found++
		}
	}
	if kept := len(s.seen.texts); kept == 0 || kept > 50 || s.seen.room < 0 {
		t.Errorf("there was room for 10,000 bytes, and %d texts are kept", kept)
	}
	if want := len(p.find(t, `attacks.text:coin`)); found != want {
		t.Errorf("with little room it finds %d cards, and not %d", found, want)
	}
}

// The fields are those of today's code. It has no prices among them, because they change.
func TestOnlySomeFieldsHaveAList(t *testing.T) {
	source, err := os.ReadFile("../../src/lookup.ts")
	if err != nil {
		t.Fatal(err)
	}
	_, after, _ := strings.Cut(string(source), "const FIELDS = new Set(['")
	names, _, _ := strings.Cut(after, "'])")
	want := strings.Split(names, "', '")
	slices.Sort(want)
	for path, p := range placesOf(t) {
		if got := slices.Sorted(maps.Keys(p.lists.columns)); !slices.Equal(got, want) {
			t.Errorf("%s has lists of %v, not of %v", path, got, want)
		}
	}
}

// ending is a context that ends after it was asked so many times.
type ending struct {
	context.Context
	left, asked int
}

func (c *ending) Err() error {
	c.asked++
	if c.asked > c.left {
		return context.DeadlineExceeded
	}
	return nil
}

func TestASearchStopsWithItsContext(t *testing.T) {
	p := placesOf(t)["/v2/cards"]
	for what, typed := range map[string]string{"all cards": `-name:nobody`, "few cards": `types:fire`} {
		q, err := Parse(typed)
		if err != nil {
			t.Fatal(err)
		}
		patient := &ending{Context: context.Background(), left: p.items.Len()}
		if _, err := Find(patient, p.items, p.lists, q); err != nil {
			t.Fatal(err)
		}
		if want := (p.reads(t, typed) + 31) / 32; patient.asked != want {
			t.Errorf("%s: Find has looked %d times whether it should stop, not %d", what, patient.asked, want)
		}
		hurried := &ending{Context: context.Background(), left: 3}
		if found, err := Find(hurried, p.items, p.lists, q); !errors.Is(err, ErrBadQuery) || found != nil || hurried.asked != 4 {
			t.Errorf("%s: after the end, Find gave %d cards and the error %v, and looked %d times", what, len(found), err, hurried.asked)
		}
	}
}

func TestListsOfOtherCardsAreRefused(t *testing.T) {
	all := placesOf(t)
	defer func() {
		if recover() == nil {
			t.Error("Find took the lists of the Japanese cards for the English ones")
		}
	}()
	place{all["/v2/cards"].items, all["/ja/v2/cards"].lists}.find(t, `name:mew`)
}

// The server does this all day: many requests use the same lists, and now and then there is a catalog with new prices. Only go test -race can say that nobody writes.
func TestManySearchAtOnceWhilePricesChange(t *testing.T) {
	catalog, err := cards.LoadJapanese(openptcg.Files())
	if err != nil {
		t.Fatal(err)
	}
	lists := NewLists(catalog.Cards())
	before := place{catalog.Cards(), lists}
	searches := []string{`name:ミュウツー`, `name:ピ*`, `types:炎 OR types:水`, `hp:>200`, `attacks.name:*`, `-rarity:x name:ex`}
	want := make([][]int, len(searches))
	for i, typed := range searches {
		want[i] = before.find(t, typed)
	}
	var all sync.WaitGroup
	for range 4 {
		all.Go(func() {
			priced := make([]jsonvalue.Value, 0, catalog.Cards().Len())
			for _, card := range catalog.Cards().All() {
				priced = append(priced, card.With("cardmarket", jsonvalue.Object(jsonvalue.Member{Key: "price", Value: jsonvalue.Number(3)})))
			}
			after := place{catalog.WithCards(priced).Cards(), lists}
			for i, typed := range searches {
				q, err := Parse(typed)
				if err != nil {
					t.Error(err)
				}
				for _, p := range []place{before, after} {
					if found, err := Find(context.Background(), p.items, p.lists, q); err != nil || !slices.Equal(found, want[i]) {
						t.Errorf("%s finds %d cards and not %d: %v", typed, len(found), len(want[i]), err)
					}
				}
			}
			q, err := Parse(`cardmarket.price:3`)
			if err != nil {
				t.Error(err)
			}
			if found, err := Find(context.Background(), after.items, after.lists, q); err != nil || len(found) != after.items.Len() {
				t.Errorf("%d cards have the new price, not all %d: %v", len(found), after.items.Len(), err)
			}
		})
	}
	all.Wait()
}
