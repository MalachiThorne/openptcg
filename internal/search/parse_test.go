package search

import (
	"bytes"
	"encoding/json"
	"errors"
	"os"
	"os/exec"
	"strings"
	"testing"

	"github.com/malachithorne/openptcg/internal/jsonvalue"
)

// searches asks scripts/golden/searches.ts for 50,000 searches, each with what today's code reads in it.
func searches(t testing.TB) []jsonvalue.Value {
	t.Helper()
	// Go remembers that a test passed until a file changes that the test has looked at. It cannot see what Node looks at.
	for _, folder := range []string{"src", "scripts/golden"} {
		if _, err := os.ReadDir("../../" + folder); err != nil {
			t.Fatal(err)
		}
	}
	var out, problems bytes.Buffer
	node := exec.Command("node", "scripts/golden/searches.ts")
	node.Dir = "../.."
	node.Stdout, node.Stderr = &out, &problems
	if err := node.Run(); err != nil {
		t.Fatalf("Node 24 has to say what is right: %v\n%s", err, problems.String())
	}
	var all []jsonvalue.Value
	r := jsonvalue.NewReader()
	for line := range bytes.Lines(out.Bytes()) {
		search, err := r.Parse("search", line)
		if err != nil {
			t.Fatal(err)
		}
		all = append(all, search)
	}
	return all
}

func inOrder(list jsonvalue.Value) (items []jsonvalue.Value) {
	for item := range list.Items() {
		items = append(items, item)
	}
	return items
}

// tree writes a search as parseQuery in src/query.ts gives it.
func tree(t testing.TB, n node) jsonvalue.Value {
	kind := func(kind string, more ...jsonvalue.Member) jsonvalue.Value {
		return jsonvalue.Object(append([]jsonvalue.Member{{Key: "kind", Value: jsonvalue.Text(kind)}}, more...)...)
	}
	several := func(parts []node) jsonvalue.Member {
		var list []jsonvalue.Value
		for _, part := range parts {
			list = append(list, tree(t, part))
		}
		return jsonvalue.Member{Key: "parts", Value: jsonvalue.List(list...)}
	}
	side := func(name string, e end) jsonvalue.Member {
		value := jsonvalue.Null()
		if !e.open {
			value = jsonvalue.Text(e.value.String())
		}
		return jsonvalue.Member{Key: name, Value: jsonvalue.Object(jsonvalue.Member{Key: "inclusive", Value: jsonvalue.Bool(e.inclusive)}, jsonvalue.Member{Key: "value", Value: value})}
	}
	switch n := n.(type) {
	case and:
		return kind("and", several(n.parts))
	case or:
		return kind("or", several(n.parts))
	case not:
		return kind("not", jsonvalue.Member{Key: "part", Value: tree(t, n.part)})
	case field:
		var match jsonvalue.Value
		switch m := n.match.(type) {
		case words:
			match = kind("words", jsonvalue.Member{Key: "text", Value: jsonvalue.Text(m.text.String())})
		case exact:
			match = kind("exact", jsonvalue.Member{Key: "text", Value: jsonvalue.Text(m.text.String())})
		case span:
			match = kind("range", side("from", m.from), side("to", m.to))
		}
		return kind("field", jsonvalue.Member{Key: "field", Value: jsonvalue.Text(n.path)}, jsonvalue.Member{Key: "match", Value: match})
	}
	t.Fatalf("a part of a search that this test does not know: %T", n)
	return jsonvalue.Value{}
}

func TestSearchesAsNodeReadsThem(t *testing.T) {
	refused, different, all := 0, 0, searches(t)
	for _, search := range all {
		both := inOrder(search)
		typed, _ := both[0].Text()
		want := string(both[1].Append(nil))
		q, err := Parse(typed)
		var got string
		if err != nil {
			refused++
			if !errors.Is(err, ErrBadQuery) || q != (Query{}) {
				t.Errorf("%q: %v is not marked as the visitor's mistake", typed, err)
			}
			words := strings.NewReplacer("bad search: malformed", "Malformed query", "bad search: write", "Write").Replace(err.Error())
			got = string(jsonvalue.Object(jsonvalue.Member{Key: "refused", Value: jsonvalue.Text(words)}).Append(nil))
		} else {
			got = string(tree(t, q.root).Append(nil))
		}
		if got != want {
			if different++; different <= 10 {
				t.Errorf("%q\ngot  %s\nwant %s", typed, got, want)
			}
		}
	}
	if len(all) != 50_000 || refused < 5_000 || refused > 25_000 {
		t.Errorf("%d searches, %d of them refused: too few of one kind to trust this test", len(all), refused)
	}
	t.Logf("%d searches, %d refused by both, %d different", len(all), refused, different)
}

func TestFiftyLevelsAndNoMore(t *testing.T) {
	for _, pair := range [][2]string{{"(", ")"}, {"-", ""}, {"NOT ", ""}} {
		for levels, want := range map[int]bool{50: true, 51: false, 100_000: false} {
			_, err := Parse(strings.Repeat(pair[0], levels) + "name:mew" + strings.Repeat(pair[1], levels))
			if got := err == nil; got != want {
				t.Errorf("%d times %q: %v", levels, pair[0], err)
			}
		}
	}
	// One after the other is not one inside the other.
	for _, part := range []string{"(name:mew) ", "-name:mew ", "NOT name:mew "} {
		if _, err := Parse(strings.Repeat(part, 100)); err != nil {
			t.Errorf("100 times %q: %v", part, err)
		}
	}
}

func TestDates(t *testing.T) {
	for typed, want := range map[string]bool{
		"2020": true, "2020/08": true, "2020-08-14": true, `"2020/08/14 09:35"`: true, "2020-08-14T09:35:00": true, "*": true,
		"2020/8/14": false, "20": false, "x": false, `""`: false, `"*"`: false, "2020/": false, "2020/08/14t": false, `"2020/08/14 09:35:0"`: false, "２０２０": false, "99999": false, "9999/99/99": true,
	} {
		for _, search := range []string{"set.releaseDate:[" + typed + " TO *]", "updatedat:<" + typed} {
			_, err := Parse(search)
			if (err == nil) != want || err != nil && !errors.Is(err, errBadDate) {
				t.Errorf("%s: %v", search, err)
			}
		}
		// Only in spans, and only in fields with a date.
		for _, search := range []string{"set.releaseDate:" + typed, "name:>" + typed} {
			if _, err := Parse(search); err != nil {
				t.Errorf("%s: %v", search, err)
			}
		}
	}
}

func FuzzParse(f *testing.F) {
	for _, typed := range []string{`name:"mr. mime" OR (hp:[60 TO *} -set.id:base1)`, `!name:(a \* b) NOT types:>=5`, "updatedAt:<2020-01-01T00:00", "name:\xff\u3000\\", `{"`} {
		f.Add(typed)
	}
	f.Fuzz(func(t *testing.T, typed string) {
		q, err := Parse(typed)
		if (err == nil) != (q.root != nil) || err != nil && !errors.Is(err, ErrBadQuery) {
			t.Fatalf("%q: %v, %v", typed, q, err)
		}
		if err == nil && !json.Valid(tree(t, q.root).Append(nil)) {
			t.Fatalf("%q: no tree", typed)
		}
	})
}

// The limit is what Node needs on the same day: node scripts/golden/searches.ts speed
func BenchmarkParse(b *testing.B) {
	var all []string
	for _, search := range searches(b) {
		typed, _ := inOrder(search)[0].Text()
		all = append(all, typed)
	}
	b.ReportAllocs()
	for b.Loop() {
		for _, typed := range all {
			_, _ = Parse(typed)
		}
	}
}
