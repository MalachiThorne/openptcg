package search

import (
	"context"
	"errors"
	"fmt"
	"runtime"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/malachithorne/openptcg/internal/jsonvalue"
)

// The odd answers of docs/go/experiments/out/quirks.txt, recorded from today's server. They look wrong, and some app may count on them.
func TestOddChoicesOfFields(t *testing.T) {
	var charizard jsonvalue.Value
	for _, card := range placesOf(t)["/v2/cards"].items.All() {
		if id, _ := card.Get("id").Text(); id == "base1-4" {
			charizard = card
		}
	}
	all := string(charizard.Append(nil))
	for typed, want := range map[string]string{
		"types.x,hp.x,name":                 `{"types":[null],"name":"Charizard"}`,
		"number,name,id":                    `{"number":"4","name":"Charizard","id":"base1-4"}`,
		"attacks.cost.x":                    `{"attacks":[{"cost":[null,null,null,null]}]}`,
		"__proto__,constructor,toString,id": `{"id":"base1-4"}`,
		"set.,id":                           `{"set":{},"id":"base1-4"}`,
		",":                                 all,
		"":                                  all,
		" id , ":                            `{"id":"base1-4"}`,
		"set.id,name,set.name":              `{"set":{"id":"base1","name":"Base"},"name":"Charizard"}`,
		"nobody":                            `{}`,
		"id,id":                             `{"id":"base1-4"}`,
	} {
		if got := string(ReadChosen(typed).From(charizard).Append(nil)); got != want {
			t.Errorf("select=%s gives\n%s, not\n%s", typed, got, want)
		}
	}
	card := parsed(t, `{"a":{"b":1,"c":2},"list":[[{"b":1}],null,[],{},3],"none":null,"empty":[],"object":{}}`)
	for typed, want := range map[string]string{
		"a.b,a": `{"a":{"b":1,"c":2}}`, "a,a.b": `{"a":{"b":1,"c":2}}`, "a.c,a.b": `{"a":{"c":2,"b":1}}`, "list.b": `{"list":[[{"b":1}],null,[],{},null]}`,
		"none": `{"none":null}`, "none.x": `{}`, "empty.x": `{"empty":[]}`, "object.x": `{"object":{}}`, "a.b.c": `{"a":{}}`,
	} {
		if got := string(ReadChosen(typed).From(card).Append(nil)); got != want {
			t.Errorf("select=%s gives %s, not %s", typed, got, want)
		}
	}
}

// A visitor can write a field a thousand levels deep that no card has, or many of them.
func TestADeepFieldCostsNothing(t *testing.T) {
	card := placesOf(t)["/v2/cards"].items.At(0)
	deep := strings.Repeat("a.", 1000) + "a"
	for what, typed := range map[string]string{"no card has it": deep, "a card has its beginning": "set." + deep + ",set.id," + strings.Repeat("set."+deep[:100]+",", 50)} {
		if n := testing.AllocsPerRun(10, func() { ReadChosen(typed).From(card) }); n > 100 {
			t.Errorf("%s: %v pieces of memory for one card", what, n)
		}
	}
	started := time.Now()
	if order, err := Sort(context.Background(), placesOf(t)["/v2/cards"].items, everyPlace(placesOf(t)["/v2/cards"].items), deep); err != nil || !slices.IsSorted(order) || time.Since(started) > time.Second {
		t.Errorf("sorting by it takes %v, error %v", time.Since(started), err)
	}
}

// Each of the 250 cards on a page has room only for what it has.
func TestThousandsOfFieldsNeedLittleMemory(t *testing.T) {
	items, fields := placesOf(t)["/v2/cards"].items, ReadChosen(thousandsOfFields())
	var before, after runtime.MemStats
	runtime.ReadMemStats(&before)
	for at := range 250 {
		if got := string(fields.From(items.At(at)).Append(nil)); !strings.Contains(got, `"id":`) {
			t.Fatalf("card %d is %s", at, got)
		}
	}
	runtime.ReadMemStats(&after)
	if made := after.TotalAlloc - before.TotalAlloc; made > 2_000_000 {
		t.Errorf("a page with thousands of fields that no card has makes %d bytes", made)
	}
}

func TestPages(t *testing.T) {
	found := []int{10, 11, 12, 13, 14}
	for _, c := range []struct{ page, pageSize, want string }{
		{"", "", "page 1 of 250: [10 11 12 13 14]"},
		{"1", "2", "page 1 of 2: [10 11]"},
		{"3", "2", "page 3 of 2: [14]"},
		{"4", "2", "page 4 of 2: []"},
		{"002", "05", "page 2 of 5: []"},
		{"1", "251", "page 1 of 250: [10 11 12 13 14]"},
		{"1", strings.Repeat("9", 400), "page 1 of 250: [10 11 12 13 14]"},
		{"9007199254740991", "250", "page 9007199254740991 of 250: []"},
		{"9007199254740992", "", "refused"},
		{strings.Repeat("9", 400), "", "refused"},
		{"0", "", "refused"}, {"", "0", "refused"}, {"-1", "", "refused"}, {"+1", "", "refused"}, {"1.5", "", "refused"}, {"1e1", "", "refused"}, {"0x10", "", "refused"},
		{"", " 2", "refused"}, {"", "٣", "refused"}, {"x", "", "refused"}, {"1\n", "", "refused"}, {"1_0", "", "refused"},
	} {
		got := "refused"
		if p, err := ReadPage(c.page, c.pageSize); err == nil {
			got = fmt.Sprintf("page %d of %d: %v", p.Number(), p.Size(), p.Of(found))
		} else if !errors.Is(err, ErrBadQuery) {
			t.Error(err)
		}
		if got != c.want {
			t.Errorf("page=%.20q pageSize=%.20q: %s, not %s", c.page, c.pageSize, got, c.want)
		}
	}
}
