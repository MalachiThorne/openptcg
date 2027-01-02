package api

import (
	"bytes"
	"context"
	"encoding/json"
	"net/url"
	"os"
	"reflect"
	"slices"
	"strings"
	"testing"

	"github.com/malachithorne/openptcg/internal/jsonvalue"
)

// Each filter once, twice and with others, odd values, unknown filters, odd pages and every address of version 1.
func TestV1AnswersAsNode(t *testing.T) {
	t.Parallel()
	var args []string
	if os.Getenv("SEARCHES") == "all" {
		args = []string{"all"}
	}
	statuses := sameAsNode(t, "v1.ts", args...)
	if statuses[200] < 1000 || statuses[404] < 15 || statuses[400] < 1 {
		t.Errorf("too few questions: %v", statuses)
	}
}

// Cards without what every real one has: no damage, no name of a weakness, empty lists.
func TestV1AnswersAsNodeForMadeUpCards(t *testing.T) {
	t.Parallel()
	lines, err := askNode("v1.ts", "made-up")
	if err != nil {
		t.Fatal(err)
	}
	r := jsonvalue.NewReader()
	for _, line := range lines {
		row, err := r.Parse("v1.ts", line)
		if err != nil {
			t.Fatal(err)
		}
		parts := slices.Collect(row.Items())
		name, _ := parts[1].Text()
		typed, _ := parts[2].Text()
		want, _ := parts[3].Text()
		var found []jsonvalue.Value
		if typed == "" || filterV1(name, typed, v1CardFilters)(parts[0]) {
			found = append(found, inV1(v1Card, parts[0]))
		}
		if got := string(jsonvalue.Object(jsonvalue.Member{Key: "cards", Value: jsonvalue.List(found...)}).Append(nil)); got != want {
			t.Errorf("%s=%s for %s\n  Node %s\n  Go   %s", name, typed, parts[0].Append(nil), want, got)
		}
	}
	if len(lines) < 3000 {
		t.Errorf("only %d questions", len(lines))
	}
}

// What the original api.pokemontcg.io answered, as test/v1.test.ts asks it.
func TestV1AnswersAsTheOriginal(t *testing.T) {
	t.Parallel()
	content, err := os.ReadFile("../../test/fixtures/original-v1.json")
	if err != nil {
		t.Fatal(err)
	}
	type card struct{ ID, Subtype, SetCode, Number, HP string }
	var recorded []struct {
		Name, Path, Key string
		Status, Count   int
		Error, Body     any
		Cards           []card
		Codes, Fields   []string
	}
	if err := json.Unmarshal(content, &recorded); err != nil {
		t.Fatal(err)
	}
	if len(recorded) < 5 {
		t.Fatalf("only %d recorded answers", len(recorded))
	}
	c, a := cardsOf(t), newAPI(&bytes.Buffer{})
	get := func(path string, into any) int {
		answer := ask(t, a, c, "GET", path, nil)
		if err := json.Unmarshal(answer.Body, into); err != nil {
			t.Fatal(err)
		}
		return answer.Status
	}
	for _, r := range recorded {
		var body map[string]any
		if status := get(r.Path, &body); status != r.Status {
			t.Errorf("%s: %d, not %d", r.Path, status, r.Status)
		}
		for _, want := range []any{r.Error, r.Body} {
			if want != nil && !reflect.DeepEqual(any(body), want) {
				t.Errorf("%s: %v, not %v", r.Path, body, want)
			}
		}
		for _, field := range r.Fields {
			if _, ok := body[r.Key].(map[string]any)[field]; !ok {
				t.Errorf("%s: no %s", r.Path, field)
			}
		}
		var sets struct{ Sets []struct{ Code string } }
		if len(r.Codes) > 0 {
			get(r.Path, &sets)
		}
		for _, code := range r.Codes {
			if !slices.ContainsFunc(sets.Sets, func(s struct{ Code string }) bool { return s.Code == code }) {
				t.Errorf("%s: no set %s", r.Path, code)
			}
		}
		if r.Cards == nil {
			continue
		}
		var page, all struct{ Cards []card }
		get(r.Path, &page)
		if len(page.Cards) != r.Count {
			t.Errorf("%s: %d cards, not %d", r.Path, len(page.Cards), r.Count)
		}
		// The original gave them in no particular order, so each is looked for in the whole list.
		path, query, _ := strings.Cut(r.Path, "?")
		params, err := url.ParseQuery(query)
		if err != nil {
			t.Fatal(err)
		}
		params.Set("pageSize", "1000")
		get(path+"?"+params.Encode(), &all)
		for _, want := range r.Cards {
			if !slices.Contains(all.Cards, want) {
				t.Errorf("%s: no card %v", r.Path, want)
			}
		}
	}
}

// A filter that fits many cards, as often as an address can hold it.
func TestV1FiltersHaveTheTimeOfASearch(t *testing.T) {
	t.Parallel()
	late, cancel := context.WithCancel(t.Context())
	cancel()
	for target, status := range map[string]int{"/v1/cards?name=a": 400, "/v1/sets": 400, "/v1/cards/base1-4": 200} {
		q, err := ReadTarget("GET", target, nil)
		if err != nil {
			t.Fatal(err)
		}
		if got := newAPI(&bytes.Buffer{}).Answer(late, cardsOf(t), q).Status; got != status {
			t.Errorf("%s: %d, not %d", target, got, status)
		}
	}
}

// Compare with: node scripts/golden/v1.ts speed
func BenchmarkV1(b *testing.B) {
	c, a := cardsOf(b), newAPI(&bytes.Buffer{})
	for _, search := range [][2]string{{"name", "name=charizard"}, {"whole set", "setCode=swsh1"}, {"text of attacks", "attackText=flip"}, {"four filters", "types=fire&hp=gte100&subtype=basic&attackDamage=gt50"}, {"everything", ""}} {
		b.Run(search[0], func(b *testing.B) {
			b.ReportAllocs()
			for b.Loop() {
				ask(b, a, c, "GET", "/v1/cards?"+search[1], nil)
			}
		})
	}
}
