package main

import (
	"bufio"
	"encoding/json"
	"os"
	"strings"
	"testing"
	"time"
)

// Whatever our reader accepts must mean the same to TypeScript.
func TestBroken(t *testing.T) {
	f, err := os.Open("../out/tcgdex/broken.jsonl")
	if err != nil {
		t.Skip(err)
	}
	defer f.Close()
	s := bufio.NewScanner(f)
	s.Buffer(nil, 1<<24)
	count, shown := map[string]int{}, 0
	for s.Scan() {
		var row []any
		if err := json.Unmarshal(s.Bytes(), &row); err != nil {
			t.Fatal(err)
		}
		v, err := read(row[0].(string))
		theirs, accepted := row[1].(string)
		_, nothing := v.(undefined)
		switch {
		case err != nil && !accepted:
			count["both refuse"]++
		case err != nil && row[2].(bool):
			count["ours refuses, TypeScript accepts a file with a syntax error"]++
		case err != nil:
			count["ours refuses, TypeScript accepts a proper file"]++
			if shown++; shown < 12 {
				t.Log(err)
			}
		case nothing && !accepted:
			count["both: nothing"]++
		case !accepted:
			count["OURS ACCEPTS, TypeScript refuses"]++
			t.Errorf("accepted %.400q", row[0])
		case string(write(nil, v)) == theirs:
			count["both the same"]++
		default:
			count["DIFFERENT"]++
			t.Errorf("ours %.300s\ntheirs %.300s", write(nil, v), theirs)
		}
	}
	for k, n := range count {
		t.Log(n, k)
	}
}

// Nothing in a file may run, and nothing may take long.
func TestHostile(t *testing.T) {
	for name, src := range map[string]string{
		"a call":        `const c: Card = { name: require("fs").readFileSync("/etc/passwd") }`,
		"a loop":        `const c: Card = { name: (() => { while (true) {} })() }`,
		"before":        "fetch('https://example.org');\nconst c: Card = { name: 'a' }",
		"after":         "const c: Card = { name: 'a' }\nfetch('https://example.org')",
		"a getter":      `const c: Card = { get name() { return 1 } }`,
		"a spread":      `const c: Card = { ...process.env }`,
		"a template":    "const c: Card = { name: `${process.env.TOKEN}` }",
		"deep nesting":  "const c: Card = " + strings.Repeat("[", 1e6),
		"deep brackets": "const c: Card = " + strings.Repeat("(", 1e6),
		"long sum":      "const c: Card = { a: " + strings.Repeat(`"a" + `, 1e5) + "x }",
	} {
		start := time.Now()
		v, err := read(src)
		if err == nil || time.Since(start) > 2*time.Second {
			t.Errorf("%s: %v %v %v", name, v, err, time.Since(start))
		}
		t.Log(name, "refused:", err, time.Since(start).Round(time.Millisecond))
	}
}
