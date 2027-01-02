package jsonvalue

import (
	"bytes"
	"encoding/json"
	"math"
	"os"
	"os/exec"
	"reflect"
	"strconv"
	"strings"
	"testing"
)

// fromNode asks scripts/golden/json.ts what JavaScript writes, one piece on each line.
func fromNode(t testing.TB, what string) []string {
	t.Helper()
	// Go remembers that a test passed until a file changes that the test has looked at. It cannot see what Node looks at.
	for _, folder := range []string{"src", "scripts/golden", "corrections", "extra", "imported", "imported/ja", "mapping"} {
		if _, err := os.ReadDir("../../" + folder); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := os.Stat("../../data/base.json"); err != nil {
		t.Fatalf("no card data yet, run \"npm run data\" first: %v", err)
	}
	var out, problems bytes.Buffer
	node := exec.Command("node", "scripts/golden/json.ts", what)
	node.Dir = "../.."
	node.Stdout, node.Stderr = &out, &problems
	if err := node.Run(); err != nil {
		t.Fatalf("Node 24 has to say what is right: %v\n%s", err, problems.String())
	}
	return strings.Split(strings.TrimSuffix(out.String(), "\n"), "\n")
}

func TestCardsAsNodeWritesThem(t *testing.T) {
	t.Parallel()
	cards := fromNode(t, "cards")
	if len(cards) < 33_210 {
		t.Errorf("only %d cards", len(cards))
	}
	r, different := NewReader(), 0
	for _, card := range cards {
		v, err := r.Parse("card", []byte(card))
		if err != nil {
			t.Fatal(err)
		}
		if got := string(v.Append(nil)); got != card {
			if different++; different <= 3 {
				t.Errorf("got  %s\nwant %s", got, card)
			}
		}
	}
	t.Logf("%d cards, %d different", len(cards), different)
}

func TestCharactersAsNodeWritesThem(t *testing.T) {
	t.Parallel()
	lines, at, different := fromNode(t, "characters"), 0, 0
	for c := range rune(0x10000) {
		if c >= 0xD800 && c <= 0xDFFF {
			continue
		}
		read := parse(t, lines[at])
		if text, _ := read.Text(); text != string(c) || string(Text(string(c)).Append(nil)) != lines[at] {
			if different++; different <= 10 {
				t.Errorf("U+%04X: read %q, written %s, want %s", c, text, Text(string(c)).Append(nil), lines[at])
			}
		}
		at++
	}
	if at != 63_488 || len(lines) != at {
		t.Errorf("%d characters and %d lines, want 63,488", at, len(lines))
	}
}

func TestNumbersAsNodeWritesThem(t *testing.T) {
	t.Parallel()
	lines, different := fromNode(t, "numbers"), 0
	if len(lines) != 299_922 {
		t.Errorf("%d numbers, want 299,922", len(lines))
	}
	for _, line := range lines {
		bits, want, _ := strings.Cut(line, " ")
		n, err := strconv.ParseUint(bits, 10, 64)
		if err != nil {
			t.Fatal(err)
		}
		number := math.Float64frombits(n)
		read, _ := parse(t, want).Number()
		if got := string(Number(number).Append(nil)); got != want || read != number {
			if different++; different <= 10 {
				t.Errorf("%s: written %s and read %v, want %s", bits, got, read, want)
			}
		}
	}
}

func TestOddJSONAsNodeReadsIt(t *testing.T) {
	t.Parallel()
	lines := fromNode(t, "odd")
	for i := 0; i+1 < len(lines); i += 2 {
		check(t, parse(t, lines[i]), lines[i+1])
	}
}

// The standard library's older reader is the second opinion. It may also refuse a number that is too large, which JavaScript does not.
func FuzzParse(f *testing.F) {
	for _, text := range []string{`{"b":[1,2.50,-0,1e21,null],"1":{"a":"\u00e9\ud800"},"b":[]}`, "[\"\xff\", true]", ` {"a" : 1e999}`, `[[{}],[{}]] `, `{"a":1,}`, "1 2"} {
		f.Add([]byte(text))
	}
	f.Fuzz(func(t *testing.T, text []byte) {
		r := NewReader()
		v, err := r.Parse("some.json", text)
		if (err == nil) != json.Valid(text) {
			t.Fatalf("%q: %v, but the older reader says %v", text, err, json.Valid(text))
		}
		if err != nil {
			if !strings.HasPrefix(err.Error(), "some.json") || !v.Missing() {
				t.Fatalf("%q: %v", text, err)
			}
			return
		}
		written := v.Append(nil)
		again, err := r.Parse("again", written)
		if err != nil || !bytes.Equal(again.Append(nil), written) {
			t.Fatalf("%q became %s and then %s, %v", text, written, again.Append(nil), err)
		}
		var before, after any
		if json.Unmarshal(text, &before) == nil && (json.Unmarshal(written, &after) != nil || !reflect.DeepEqual(before, after)) {
			t.Fatalf("%q became %s", text, written)
		}
	})
}

// A page of 250 whole cards, the most that one answer has. The limit is 1.1 ms on the computer where the trial in docs/go/experiments/store needs 0.56.
func BenchmarkPage(b *testing.B) {
	lines := fromNode(b, "cards")
	r, cards := NewReader(), []Value{}
	for _, card := range lines[9000:9250] {
		v, err := r.Parse("card", []byte(card))
		if err != nil {
			b.Fatal(err)
		}
		cards = append(cards, v)
	}
	page := List(cards...)
	buffer := page.Append(nil)
	b.SetBytes(int64(len(buffer)))
	b.ReportAllocs()
	for b.Loop() {
		buffer = page.Append(buffer[:0])
	}
}

func BenchmarkReadAllCards(b *testing.B) {
	lines := fromNode(b, "cards")
	for b.Loop() {
		r := NewReader()
		for _, card := range lines {
			if _, err := r.Parse("card", []byte(card)); err != nil {
				b.Fatal(err)
			}
		}
	}
}
