package api

import (
	"bytes"
	"encoding/json"
	"fmt"
	"net/http"
	"os"
	"os/exec"
	"reflect"
	"strings"
	"testing"
	"unicode/utf8"
)

// askNode gives the lines that a program in scripts/golden writes about today's code.
func askNode(program string, args ...string) ([][]byte, error) {
	// Go remembers that a test passed until a file changes that the test has looked at. It cannot see what Node looks at.
	for _, folder := range []string{"src", "scripts/golden", "corrections", "extra", "imported", "imported/ja", "mapping", "rules"} {
		if _, err := os.ReadDir("../../" + folder); err != nil {
			return nil, err
		}
	}
	var out, problems bytes.Buffer
	node := exec.Command("node", append([]string{"scripts/golden/" + program}, args...)...)
	node.Dir = "../.."
	node.Stdout, node.Stderr = &out, &problems
	if err := node.Run(); err != nil {
		return nil, fmt.Errorf("Node 24 has to say what is right: %w\n%s", err, problems.String())
	}
	return bytes.Split(bytes.TrimSpace(out.Bytes()), []byte("\n")), nil
}

// asNode writes a question as scripts/golden/address.ts does.
func asNode(q Question, err error) string {
	if err != nil {
		return "null"
	}
	path, params := q.Path, [][2]string{}
	if path == nil {
		path = []string{}
	}
	for _, p := range q.Params {
		params = append(params, [2]string{p.Name, p.Value})
	}
	var out strings.Builder
	w := json.NewEncoder(&out)
	w.SetEscapeHTML(false)
	if err := w.Encode([]any{path, params}); err != nil {
		panic(err)
	}
	return strings.TrimSpace(out.String())
}

func TestReadsWhatNodeReads(t *testing.T) {
	t.Parallel()
	lines, err := askNode("address.ts")
	if err != nil {
		t.Fatal(err)
	}
	wrong, refused := 0, 0
	for _, line := range lines {
		var row []any
		if err := json.Unmarshal(line, &row); err != nil {
			t.Fatal(err)
		}
		var got any
		q, err := ReadTarget("GET", row[0].(string), nil)
		if err := json.Unmarshal([]byte(asNode(q, err)), &got); err != nil {
			t.Fatal(err)
		}
		if row[1] == nil {
			refused++
		}
		if !reflect.DeepEqual(got, row[1]) {
			if wrong++; wrong <= 10 {
				t.Errorf("%q\n  Node %q\n  Go   %q", row[0], row[1], got)
			}
		}
	}
	if wrong > 0 || len(lines) != 340_000 {
		t.Errorf("%d of %d differ", wrong, len(lines))
	}
	t.Logf("%d addresses, %d of them refused", len(lines), refused)
}

func TestReadTarget(t *testing.T) {
	t.Parallel()
	for _, c := range []struct{ method, target, want string }{
		{"GET", "/v2/cards?q=a&page=1&q=b&Q=c&q=", `[["v2","cards"],[["q","a"],["page","1"],["q","b"],["Q","c"],["q",""]]]`},
		{"GET", "/v2/cards?q=pokédex", "null"},
		{"GET", "/v2/cards/\xff", "null"},
		{"GET", "/v2/a b", "null"},
		{"GET", "", "null"},
		{"GET", "//", "null"},
		{"GET", "v2/types", "null"},
		{"GET", "http://cards.example:3000/v2/types?a=1", `[["v2","types"],[["a","1"]]]`},
		{"GET", "ftp://cards.example/v2/types", "null"},
		{"GET", "*", `[["*"],[]]`},
		// A broken path only matters where it is looked at, and a broken address always.
		{"HEAD", "/v2/cards/100%", "null"},
		{"POST", "/v2/cards/100%", "[[],[]]"},
		{"OPTIONS", "/v2/cards/%FF", "[[],[]]"},
		{"POST", "//", "null"},
	} {
		if got := asNode(ReadTarget(c.method, c.target, nil)); got != c.want {
			t.Errorf("%s %s: %s, not %s", c.method, c.target, got, c.want)
		}
	}
	header := http.Header{"X": {"y"}}
	if q, err := ReadTarget("OPTIONS", "/", header); err != nil || q.Method != "OPTIONS" || q.Header.Get("X") != "y" {
		t.Errorf("method and header have to arrive: %v %v", q, err)
	}
}

// go test -fuzz ReadTarget -fuzztime 1m ./internal/api
func FuzzReadTarget(f *testing.F) {
	for _, target := range []string{"/v2/cards?q=name:mew&page=2", "/x/../v2//sets/%2e%2E/./a%2Fb?a=%zz&&=+", `/\a:b@[::1]:80\v2?%C3`, "http://x:1/v2#a", "//%41", "*"} {
		f.Add(target)
	}
	f.Fuzz(func(t *testing.T, target string) {
		q, err := ReadTarget("GET", target, nil)
		if err != nil {
			return
		}
		for _, part := range q.Path {
			if part == "" || !utf8.ValidString(part) {
				t.Errorf("%q: part %q", target, part)
			}
		}
		for _, p := range q.Params {
			if !utf8.ValidString(p.Name) || !utf8.ValidString(p.Value) {
				t.Errorf("%q: parameter %q", target, p)
			}
		}
		if len(q.Path)+len(q.Params) > len(target) {
			t.Errorf("%q: more parts than letters", target)
		}
	})
}

// Compare with: node scripts/golden/address.ts speed
func BenchmarkReadTarget(b *testing.B) {
	for name, target := range map[string]string{
		"ordinary": "/v2/cards?q=set.name%3A%22Base%20Set%22%20supertype%3Apok%C3%A9mon&orderBy=-set.releaseDate,number&page=2&pageSize=50&select=id,name",
		// What a stranger can do with the 16 KB an address may have.
		"16 KB of &a":  "/v2/cards?" + strings.Repeat("&a", 8000),
		"16 KB of %C3": "/v2/cards?q=" + strings.Repeat("%C3", 5300),
		"16 KB of ../": "/" + strings.Repeat("a/../", 3200),
	} {
		b.Run(name, func(b *testing.B) {
			b.ReportAllocs()
			for b.Loop() {
				if _, err := ReadTarget("GET", target, nil); err != nil {
					b.Fatal(err)
				}
			}
		})
	}
}
