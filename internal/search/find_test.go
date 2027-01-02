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
	"os"
	"os/exec"
	"runtime"
	"slices"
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

// foundByNode gives each search with what today's code finds.
func foundByNode(t testing.TB, args ...string) [][]byte {
	t.Helper()
	// Go remembers that a test passed until a file changes that the test has looked at. It cannot see what Node looks at.
	for _, folder := range []string{"src", "scripts", "scripts/golden", "corrections", "extra", "imported", "imported/ja", "mapping", "rules"} {
		if _, err := os.ReadDir("../../" + folder); err != nil {
			t.Fatal(err)
		}
	}
	var out, problems bytes.Buffer
	node := exec.Command("node", append([]string{"scripts/golden/finds.ts"}, args...)...)
	node.Dir = "../.."
	node.Stdout, node.Stderr = &out, &problems
	if err := node.Run(); err != nil {
		t.Fatalf("Node 24 has to say what is right: %v\n%s", err, problems.String())
	}
	return bytes.Split(bytes.TrimSpace(out.Bytes()), []byte("\n"))
}

// A part of the searches is enough for every change, because all of them keep Node busy for minutes. SEARCHES=all asks all 50,000 that are made up, and all that compare.ts makes.
func TestFindsWhatNodeFinds(t *testing.T) {
	t.Parallel()
	all := placesOf(t)
	kinds := map[string]int{"made-up": 16, "real": 16}
	for kind, parts := range kinds {
		run := []int{1}
		if os.Getenv("SEARCHES") == "all" {
			run = nil
			for part := range parts {
				run = append(run, part)
			}
		}
		t.Run(kind, func(t *testing.T) {
			t.Parallel()
			var mu sync.Mutex
			type count struct{ searches, nothing, refused, cards int }
			counts, different := map[string]*count{}, 0
			for path := range all {
				counts[path] = &count{}
			}
			slots := make(chan struct{}, max(1, runtime.NumCPU()/2))
			var workers sync.WaitGroup
			for _, part := range run {
				workers.Go(func() {
					slots <- struct{}{}
					defer func() { <-slots }()
					for _, line := range foundByNode(t, kind, fmt.Sprint(parts), fmt.Sprint(part)) {
						path, typed, want, got := compared(t, all, line)
						mu.Lock()
						c := counts[path]
						c.searches++
						c.cards += got.count
						switch {
						case got.refused:
							c.refused++
						case got.count == 0:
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
			for path, c := range counts {
				t.Logf("%s in %s: %d searches, %d find nothing, %d are refused, the others find %d in all", kind, path, c.searches, c.nothing, c.refused, c.cards)
			}
			t.Logf("%s: %d different", kind, different)
			if c := counts["/v2/cards"]; kind == "real" && c.nothing+c.refused > c.searches*2/3 {
				t.Errorf("only %d of %d searches find a card, which proves little", c.searches-c.nothing-c.refused, c.searches)
			}
		})
	}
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
	// An end that is no date is a mistake only when a card with a date is looked at, and the lists may have left all of them out.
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
	for _, line := range foundByNode(b, "crowd") {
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
