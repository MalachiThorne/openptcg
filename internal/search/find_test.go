package search

import (
	"bytes"
	"context"
	"crypto/sha1"
	"encoding/binary"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"maps"
	"os"
	"os/exec"
	"runtime"
	"slices"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/malachithorne/openptcg"
	"github.com/malachithorne/openptcg/internal/cards"
	"github.com/malachithorne/openptcg/internal/config"
)

// place is one of the four lists that can be searched.
type place struct {
	items cards.List
	lists *Lists
}

// places has the real cards and sets. They never change, so all tests share them.
var places = sync.OnceValues(func() (map[string]place, error) {
	english, err := cards.LoadEnglish(openptcg.Files(), "../../data", config.OriginalImages)
	if err != nil {
		return nil, err
	}
	japanese, err := cards.LoadJapanese(openptcg.Files())
	if err != nil {
		return nil, err
	}
	all := map[string]place{}
	for path, items := range map[string]cards.List{"/v2/cards": english.Cards(), "/v2/sets": english.Sets(), "/ja/v2/cards": japanese.Cards(), "/ja/v2/sets": japanese.Sets()} {
		all[path] = place{items, NewLists(items)}
	}
	return all, nil
})

func placesOf(t testing.TB) map[string]place {
	t.Helper()
	all, err := places()
	if err != nil {
		t.Fatal(err)
	}
	return all
}

func (p place) find(t testing.TB, typed string) []int {
	t.Helper()
	q, err := Parse(typed)
	if err != nil {
		t.Fatalf("%q: %v", typed, err)
	}
	found, err := Find(context.Background(), p.items, p.lists, q)
	if err != nil {
		t.Fatalf("%q: %v", typed, err)
	}
	return found
}

func (p place) ids(found []int) []string {
	ids := []string{}
	for _, at := range found {
		id, _ := p.items.At(at).Get("id").Text()
		ids = append(ids, id)
	}
	return ids
}

// askNode gives the lines that a program in scripts/golden writes about today's code.
func askNode(program string, args ...string) ([][]byte, error) {
	// Go remembers that a test passed until a file changes that the test has looked at. It cannot see what Node looks at.
	for _, folder := range []string{"src", "scripts", "scripts/golden", "corrections", "extra", "imported", "imported/ja", "mapping", "rules"} {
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

// A part of the searches is enough for every change, because all of them keep Node busy for minutes. SEARCHES=all asks all 50,000 that are made up, and all that compare.ts makes.
// The made-up ones rarely find anything. That is why there are also those made from what the cards say.
func TestFindsWhatNodeFinds(t *testing.T) {
	t.Parallel()
	all, parts := placesOf(t), map[string]int{"made-up": 64, "real": 16}
	run := func(kind string) []int { return []int{1} }
	if os.Getenv("SEARCHES") == "all" {
		parts = map[string]int{"made-up": 16, "real": 4}
		run = func(kind string) []int { return numbersBelow(parts[kind]) }
	}
	lines, slots := make(chan []string), make(chan struct{}, max(1, runtime.NumCPU()/4))
	var nodes, workers sync.WaitGroup
	for kind, of := range parts {
		for _, part := range run(kind) {
			nodes.Go(func() {
				slots <- struct{}{}
				defer func() { <-slots }()
				found, err := askNode("finds.ts", kind, strconv.Itoa(of), strconv.Itoa(part))
				if err != nil {
					t.Error(err)
				}
				for _, line := range found {
					lines <- []string{kind, string(line)}
				}
			})
		}
	}
	go func() { nodes.Wait(); close(lines) }()

	type count struct{ searches, nothing, refused, cards int }
	var mu sync.Mutex
	counts, different := map[string]*count{}, 0
	for range max(1, runtime.NumCPU()/2) {
		workers.Go(func() {
			for line := range lines {
				path, typed, want, got := compared(t, all, []byte(line[1]))
				mu.Lock()
				c := counts[line[0]+" in "+path]
				if c == nil {
					c = &count{}
					counts[line[0]+" in "+path] = c
				}
				c.searches++
				c.cards += got.count
				if got.refused {
					c.refused++
				} else if got.count == 0 {
					c.nothing++
				}
				if want != got.text {
					if different++; different <= 10 {
						t.Errorf("%s %q\nNode %s\nGo   %s", path, typed, want, got.text)
					}
				}
				mu.Unlock()
			}
		})
	}
	workers.Wait()
	for _, what := range slices.Sorted(maps.Keys(counts)) {
		c := counts[what]
		t.Logf("%s: %d searches, %d find nothing, %d are refused, the others find %d in all", what, c.searches, c.nothing, c.refused, c.cards)
		if strings.HasPrefix(what, "real") && c.searches-c.nothing-c.refused < c.searches/3 {
			t.Errorf("%s: too few find something, which proves little", what)
		}
	}
	t.Logf("%d different", different)
	if len(counts) != 6 {
		t.Errorf("only %d of 6 kinds were compared", len(counts))
	}
}

func numbersBelow(n int) (numbers []int) {
	for i := range n {
		numbers = append(numbers, i)
	}
	return numbers
}

type outcome struct {
	text    string
	count   int
	refused bool
}

// compared runs one search, with the word lists and without them.
func compared(t *testing.T, all map[string]place, line []byte) (path, typed, want string, got outcome) {
	var parts []json.RawMessage
	if err := errors.Join(json.Unmarshal(line, &parts), json.Unmarshal(parts[0], &path), json.Unmarshal(parts[1], &typed)); err != nil {
		t.Errorf("%s: %v", line, err)
		return path, typed, "", got
	}
	wanted := make([]string, len(parts)-2)
	for i, part := range parts[2:] {
		wanted[i] = string(part)
	}
	want = strings.Join(wanted, ",")
	p := all[path]
	q, err := Parse(typed)
	var found []int
	if err == nil {
		found, err = Find(context.Background(), p.items, p.lists, q)
	}
	if err != nil {
		if !errors.Is(err, ErrBadQuery) {
			t.Errorf("%q: %v is not marked as the visitor's mistake", typed, err)
		}
		words := strings.NewReplacer("bad search: malformed", "Malformed query", "bad search: write", "Write").Replace(err.Error())
		return path, typed, want, outcome{text: fmt.Sprintf("%q", words), refused: true}
	}
	places := make([]byte, 0, 4*len(found))
	for _, at := range found {
		places = binary.LittleEndian.AppendUint32(places, uint32(at))
	}
	sum := sha1.Sum(places)
	first, err := json.Marshal(p.ids(found[:min(len(found), 20)]))
	if err != nil {
		t.Error(err)
	}
	// Parse has refused badly written dates in the fields that have some. In any other field, the lists may have left out the one card with a date.
	if slow, err := Find(context.Background(), p.items, nil, q); !errors.Is(err, errBadDate) && (err != nil || !slices.Equal(slow, found)) {
		t.Errorf("%s %q finds %d with word lists and %d without them: %v", path, typed, len(found), len(slow), err)
	}
	return path, typed, want, outcome{text: fmt.Sprintf("%d,%q,%s", len(found), hex.EncodeToString(sum[:]), first), count: len(found)}
}

// Each kind alone, and with the number of cards found: a search that finds nothing measures nothing. The limit is what Node needs on the same day: node scripts/golden/finds.ts speed
func BenchmarkFind(b *testing.B) {
	all := placesOf(b)
	type search struct {
		place
		q Query
	}
	var kinds []string
	searches := map[string][]search{}
	lines, err := askNode("finds.ts", "crowd")
	if err != nil {
		b.Fatal(err)
	}
	for _, line := range lines {
		var parts [3]string
		if err := json.Unmarshal(line, &parts); err != nil {
			b.Fatal(err)
		}
		q, err := Parse(parts[2])
		if err != nil {
			b.Fatal(err)
		}
		if searches[parts[0]] == nil {
			kinds = append(kinds, parts[0])
		}
		searches[parts[0]] = append(searches[parts[0]], search{all[parts[1]], q})
	}
	// As in the server, where a search may take only so long.
	ctx, stop := context.WithTimeout(context.Background(), time.Hour)
	defer stop()
	for _, kind := range kinds {
		b.Run(kind, func(b *testing.B) {
			hits := 0
			for b.Loop() {
				hits = 0
				for _, s := range searches[kind] {
					found, err := Find(ctx, s.items, s.lists, s.q)
					if err != nil {
						b.Fatal(err)
					}
					hits += len(found)
				}
			}
			b.ReportMetric(float64(b.Elapsed().Nanoseconds())/float64(b.N)/float64(len(searches[kind])), "ns/search")
			b.ReportMetric(float64(hits), "cards")
		})
	}
}
