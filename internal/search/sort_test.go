package search

import (
	"context"
	"crypto/sha1"
	"encoding/binary"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"maps"
	"os"
	"slices"
	"strconv"
	"strings"
	"testing"

	"github.com/malachithorne/openptcg"
	"github.com/malachithorne/openptcg/internal/cards"
	"github.com/malachithorne/openptcg/internal/jsonvalue"
	"github.com/malachithorne/openptcg/internal/text"
)

// priced has numbers as prices have them, which are not in the repository. scripts/golden/sorts.ts makes the same.
func priced(t testing.TB) cards.List {
	t.Helper()
	catalog, err := cards.LoadJapanese(openptcg.Files())
	if err != nil {
		t.Fatal(err)
	}
	var all []jsonvalue.Value
	for at, card := range catalog.Cards().All() {
		if at%3 != 0 {
			low := jsonvalue.Object(jsonvalue.Member{Key: "low", Value: jsonvalue.Number(float64(at*7919%1000) / 4)})
			card = card.With("cardmarket", jsonvalue.Object(jsonvalue.Member{Key: "prices", Value: low}))
		}
		all = append(all, card)
	}
	return catalog.WithCards(all).Cards()
}

func everyPlace(items cards.List) []int {
	all := make([]int, items.Len())
	for i := range all {
		all[i] = i
	}
	return all
}

func TestSortsEveryFieldAsNodeDoes(t *testing.T) {
	t.Parallel()
	all := maps.Clone(placesOf(t))
	all["/ja/v2/cards"] = place{items: priced(t)}
	lines, err := askNode("sorts.ts", "fields")
	if err != nil {
		t.Fatal(err)
	}
	count := map[string]int{}
	for _, line := range lines {
		var path, orderBy, want string
		var first []string
		if err := json.Unmarshal(line, &[]any{&path, &orderBy, &want, &first}); err != nil {
			t.Fatal(err)
		}
		p := all[path]
		found, err := Sort(context.Background(), p.items, everyPlace(p.items), orderBy)
		if err != nil {
			t.Fatal(err)
		}
		places := make([]byte, 0, 4*len(found))
		for _, at := range found {
			places = binary.LittleEndian.AppendUint32(places, uint32(at))
		}
		if sum := sha1.Sum(places); hex.EncodeToString(sum[:]) != want {
			t.Errorf("%s by %s begins with\n%s, in Node with\n%s", path, orderBy, p.ids(found[:20]), first)
		}
		count[path]++
	}
	t.Logf("orders compared: %v", count)
	if len(count) != 4 || count["/v2/cards"] < 2*40 {
		t.Errorf("too few orders: %v", count)
	}
}

// What an app gets, letter by letter: found, sorted, cut and with the chosen fields.
func TestPagesAsNodeWritesThem(t *testing.T) {
	t.Parallel()
	all, asked, refused := placesOf(t), 0, 0
	part := []string{"8", "1"}
	if os.Getenv("SEARCHES") == "all" {
		part = []string{"1", "0"}
	}
	lines, err := askNode("sorts.ts", append([]string{"pages"}, part...)...)
	if err != nil {
		t.Fatal(err)
	}
	for _, line := range lines {
		var path, want, beginning string
		var id *string
		var params map[string]string
		if err := json.Unmarshal(line, &[]any{&path, &id, &params, &want, &beginning}); err != nil {
			t.Fatal(err)
		}
		got, err := answer(all[path], id, params)
		if errors.Is(err, ErrBadQuery) {
			got = "refused"
			refused++
		} else if err != nil {
			t.Fatal(err)
		}
		if sum := sha1.Sum([]byte(got)); hex.EncodeToString(sum[:]) != want {
			t.Errorf("%s %v\nNode %s\nGo   %.300s", path, params, beginning, got)
		}
		asked++
	}
	t.Logf("%d answers compared, %d of them refused", asked, refused)
	if asked < 500 || refused > asked/4 {
		t.Error("that proves little")
	}
}

func answer(p place, id *string, params map[string]string) (string, error) {
	fields := ReadChosen(params["select"])
	if id != nil {
		for _, item := range p.items.All() {
			if got, _ := item.Get("id").Text(); got == *id {
				return string(jsonvalue.Object(jsonvalue.Member{Key: "data", Value: fields.From(item)}).Append(nil)), nil
			}
		}
		return "", fmt.Errorf("there is no %s", *id)
	}
	page, err := ReadPage(params["page"], params["pageSize"])
	if err != nil {
		return "", err
	}
	found := everyPlace(p.items)
	// Not strings.TrimSpace, which trims U+0085 and not U+FEFF.
	if q := text.TrimSpace(params["q"]); q != "" && q != "*" && q != "*:*" {
		read, err := Parse(q)
		if err != nil {
			return "", err
		}
		if found, err = Find(context.Background(), p.items, p.lists, read); err != nil {
			return "", err
		}
	}
	if found, err = Sort(context.Background(), p.items, found, params["orderBy"]); err != nil {
		return "", err
	}
	var data []jsonvalue.Value
	for _, at := range page.Of(found) {
		data = append(data, fields.From(p.items.At(at)))
	}
	number := func(n int) jsonvalue.Value { return jsonvalue.Number(float64(n)) }
	return string(jsonvalue.Object(
		jsonvalue.Member{Key: "data", Value: jsonvalue.List(data...)}, jsonvalue.Member{Key: "page", Value: number(page.Number())}, jsonvalue.Member{Key: "pageSize", Value: number(page.Size())},
		jsonvalue.Member{Key: "count", Value: number(len(data))}, jsonvalue.Member{Key: "totalCount", Value: number(len(found))},
	).Append(nil)), nil
}

func TestEqualAndMissingValues(t *testing.T) {
	items := priced(t)
	price := func(at int) (float64, bool) { return items.At(at).Get("cardmarket").Get("prices").Get("low").Number() }
	for _, orderBy := range []string{"cardmarket.prices.low", "-cardmarket.prices.low", "+cardmarket.prices.low", " - , cardmarket.prices.low"} {
		found, err := Sort(context.Background(), items, everyPlace(items), orderBy)
		if err != nil {
			t.Fatal(err)
		}
		equal, none := 0, 0
		for i := 1; i < len(found); i++ {
			a, hasA := price(found[i-1])
			b, hasB := price(found[i])
			switch {
			case !hasA && hasB:
				t.Fatalf("%s: an item without a price stands before one with a price", orderBy)
			case hasA == hasB && a == b:
				equal++
				if found[i-1] > found[i] {
					t.Fatalf("%s: two equal items have changed places", orderBy)
				}
			case hasA && hasB && (a > b) != (orderBy[0] == '-'):
				t.Fatalf("%s: %v stands before %v", orderBy, a, b)
			}
			if !hasB {
				none++
			}
		}
		if equal < 1000 || none < 1000 {
			t.Errorf("only %d are equal and %d have no price, which proves little", equal, none)
		}
	}
}

func TestSortLeavesWhatWasFoundAlone(t *testing.T) {
	items := placesOf(t)["/v2/sets"].items
	found := []int{5, 3, 9, 3}
	sorted, err := Sort(context.Background(), items, found, "-id")
	if err != nil || !slices.Equal(found, []int{5, 3, 9, 3}) || len(sorted) != 4 {
		t.Errorf("found is now %v, sorted %v, error %v", found, sorted, err)
	}
	if sorted, err = Sort(context.Background(), items, found, " , "); err != nil || !slices.Equal(sorted, found) {
		t.Errorf("without a field the order is %v, and the error %v", sorted, err)
	}
}

// A field with numbers and texts is on no card, but an app may send its own question about the next one.
func TestNumbersNextToTexts(t *testing.T) {
	number, word := jsonvalue.Number, jsonvalue.Text
	items := someCards(t, "x", number(10), word("9"), word("mew"), jsonvalue.Bool(true), number(8.5), jsonvalue.Null(), word("Abra"))
	for orderBy, want := range map[string][]int{"x": {4, 1, 0, 6, 2, 3, 5}, "-x": {3, 2, 6, 0, 1, 4, 5}} {
		if got, err := Sort(context.Background(), items, []int{0, 1, 2, 3, 4, 5, 6}, orderBy); err != nil || !slices.Equal(got, want) {
			t.Errorf("by %s the order is %v, not %v: %v", orderBy, got, want, err)
		}
	}
	// "number" goes by its first digits, whatever is around them. A card without digits comes after all others, but before one without a number.
	items = someCards(t, "number", word("TG04"), word("x"), word("H3"), jsonvalue.Null(), number(5), word("10a2"))
	if got, err := Sort(context.Background(), items, []int{0, 1, 2, 3, 4, 5}, "number"); err != nil || !slices.Equal(got, []int{2, 0, 4, 5, 1, 3}) {
		t.Errorf("by number the order is %v: %v", got, err)
	}
}

// someCards gives the first Japanese cards these values of a field.
func someCards(t *testing.T, field string, values ...jsonvalue.Value) cards.List {
	t.Helper()
	catalog, err := cards.LoadJapanese(openptcg.Files())
	if err != nil {
		t.Fatal(err)
	}
	var all []jsonvalue.Value
	for at, card := range catalog.Cards().All() {
		if at < len(values) {
			card = card.With(field, values[at])
		}
		all = append(all, card)
	}
	return catalog.WithCards(all).Cards()
}

func TestAFieldCostsOnlyWhatItDecides(t *testing.T) {
	items := placesOf(t)["/v2/cards"].items
	all := everyPlace(items)
	cost := func(orderBy string) float64 {
		return testing.AllocsPerRun(1, func() {
			if _, err := Sort(context.Background(), items, all, orderBy); err != nil {
				t.Fatal(err)
			}
		})
	}
	// Many cards have the same name or no text, so the next field is asked for.
	if once, often := cost("name"), cost("name,-name,+name,name,name,name,name,name,name,name"); often > once*1.1 {
		t.Errorf("sorting by name needs memory %v times, and %v times when it is written ten times", once, often)
	}
	// No two cards have the same ID.
	if one, more := cost("id"), cost("id,attacks.text,flavorText,images.large"); more > one*1.1 {
		t.Errorf("sorting by ID needs memory %v times, and %v times with fields behind it that decide nothing", one, more)
	}
}

func TestAtMostTenFields(t *testing.T) {
	items := placesOf(t)["/v2/sets"].items
	if _, err := Sort(context.Background(), items, nil, "a,b,c,d,e,f,g,h,i,j,, "); err != nil {
		t.Errorf("ten fields are refused: %v", err)
	}
	if _, err := Sort(context.Background(), items, nil, "a,b,c,d,e,f,g,h,i,j,k"); !errors.Is(err, ErrBadQuery) {
		t.Errorf("eleven fields give the error %v", err)
	}
	if _, err := Sort(context.Background(), items, nil, "a,a,a,a,a,a,a,a,a,a,a"); !errors.Is(err, ErrBadQuery) {
		t.Errorf("eleven times the same field gives the error %v", err)
	}
}

// The limit is what Node needs on the same day: node scripts/golden/sorts.ts speed
func BenchmarkSortAllCards(b *testing.B) {
	items := placesOf(b)["/v2/cards"].items
	all := everyPlace(items)
	for _, c := range [][2]string{
		{"name", "name"}, {"ten times the same", "images.large" + strings.Repeat(",images.large", 9)}, {"ten times one with equal values", "attacks.text" + strings.Repeat(",attacks.text", 9)},
		{"ten long ones", "attacks.text,abilities.text,flavorText,rules,images.small,images.large,name,artist,attacks.name,set.name"},
	} {
		b.Run(c[0], func(b *testing.B) {
			b.ReportAllocs()
			for b.Loop() {
				if _, err := Sort(context.Background(), items, all, c[1]); err != nil {
					b.Fatal(err)
				}
			}
		})
	}
}

// What a page costs when somebody asks for thousands of fields that no card has.
func BenchmarkSelectThousands(b *testing.B) {
	items, typed := placesOf(b)["/v2/cards"].items, thousandsOfFields()
	b.ReportAllocs()
	for b.Loop() {
		fields := ReadChosen(typed)
		for at := range 250 {
			fields.From(items.At(at))
		}
	}
}

// thousandsOfFields is as long as an address may be.
func thousandsOfFields() string {
	var b strings.Builder
	for i := 0; b.Len() < 16_000; i++ {
		b.WriteString(strconv.FormatInt(int64(i), 36))
		b.WriteByte(',')
	}
	return b.String() + "id"
}
