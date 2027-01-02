package cards

import (
	"bytes"
	"crypto/sha256"
	"fmt"
	"io/fs"
	"maps"
	"os"
	"os/exec"
	"slices"
	"strings"
	"testing"
	"testing/fstest"

	"github.com/malachithorne/openptcg"
	"github.com/malachithorne/openptcg/internal/config"
	"github.com/malachithorne/openptcg/internal/jsonvalue"
)

const dataDir = "../../data"

// fromNode gives the lines of each catalog as today's code puts it together.
func fromNode(t *testing.T) map[string][]string {
	t.Helper()
	// Go remembers that a test passed until a file changes that the test has looked at. It cannot see what Node looks at.
	for _, folder := range []string{"src", "scripts/golden", "corrections", "extra", "imported", "imported/ja", "mapping", "rules"} {
		if _, err := os.ReadDir("../../" + folder); err != nil {
			t.Fatal(err)
		}
	}
	var out, problems bytes.Buffer
	node := exec.Command("node", "scripts/golden/cards.ts")
	node.Dir = "../.."
	node.Stdout, node.Stderr = &out, &problems
	if err := node.Run(); err != nil {
		t.Fatalf("Node 24 has to say what is right: %v\n%s", err, problems.String())
	}
	catalogs, name := map[string][]string{}, ""
	for line := range strings.Lines(out.String()) {
		line = strings.TrimSuffix(line, "\n")
		if begun, ok := strings.CutPrefix(line, "catalog "); ok {
			name = begun
			continue
		}
		catalogs[name] = append(catalogs[name], line)
	}
	return catalogs
}

// linesOf writes a catalog as scripts/golden/cards.ts does.
func linesOf(c *Catalog) []string {
	var lines []string
	for _, set := range c.Sets().All() {
		lines = append(lines, "set "+string(set.Append(nil)))
	}
	for _, card := range c.Cards().All() {
		lines = append(lines, "card "+string(card.Append(nil)))
	}
	links := maps.Collect(c.Links())
	for _, id := range slices.Sorted(maps.Keys(links)) {
		lines = append(lines, fmt.Sprintf("link %s %d %d %t", id, links[id].TCGplayer, links[id].Cardmarket, links[id].Reverse))
	}
	return lines
}

// differences says in which lines two catalogs are not the same, and shows both from shortly before that place.
func differences(node, goes []string) []string {
	var found []string
	for i := range max(len(node), len(goes)) {
		a, b := "(nothing)", "(nothing)"
		if i < len(node) {
			a = node[i]
		}
		if i < len(goes) {
			b = goes[i]
		}
		if a == b {
			continue
		}
		at := 0
		for at < min(len(a), len(b)) && a[at] == b[at] {
			at++
		}
		near := func(line string) string { return line[max(0, at-40):min(len(line), at+40)] }
		found = append(found, fmt.Sprintf("line %d, %.40s\n  Node: %s\n  Go:   %s", i+1, a, near(a), near(b)))
	}
	return found
}

func english(t testing.TB, repository fs.FS, images config.Images) *Catalog {
	t.Helper()
	c, err := LoadEnglish(repository, dataDir, images)
	if err != nil {
		t.Fatal(err)
	}
	return c
}

func japanese(t testing.TB) *Catalog {
	t.Helper()
	c, err := LoadJapanese(openptcg.Files())
	if err != nil {
		t.Fatal(err)
	}
	return c
}

// atLeast is how much there has to be to compare. Without it, two versions that load nothing, or both miss the same file, would count as equal.
// Cards never go away, so these are nearly the numbers of 2027-01-02: 206 sets and 21,673 cards in English, 100 and 11,537 in Japanese.
var atLeast = map[string]struct{ sets, cards int }{
	"English original": {206, 21_600}, "English tcgdex": {206, 21_600}, "Japanese original": {100, 11_500},
}

// This is what "npm run compare -- cards" runs.
func TestEveryCardAsNodeHasIt(t *testing.T) {
	t.Parallel()
	node := fromNode(t)
	for name, c := range map[string]*Catalog{
		"English original":  english(t, openptcg.Files(), config.OriginalImages),
		"English tcgdex":    english(t, openptcg.Files(), config.TCGdexImages),
		"Japanese original": japanese(t),
	} {
		if least := atLeast[name]; c.Sets().Len() < least.sets || c.Cards().Len() < least.cards {
			t.Errorf("%s: only %d sets and %d cards, and there were at least %d and %d. Is a file missing?", name, c.Sets().Len(), c.Cards().Len(), least.sets, least.cards)
		}
		lines := linesOf(c)
		found := differences(node[name], lines)
		for _, difference := range found[:min(len(found), 5)] {
			t.Errorf("%s: %s", name, difference)
		}
		if len(found) > 5 {
			t.Errorf("%s: and %d more", name, len(found)-5)
		}
		t.Logf("%s: %d sets, %d cards, %d links, %d differences. Fingerprint: Node %s, Go %s", name, c.Sets().Len(), c.Cards().Len(), len(c.links), len(found), fingerprint(node[name]), fingerprint(lines))
	}
}

func fingerprint(lines []string) string {
	return fmt.Sprintf("%x", sha256.Sum256([]byte(strings.Join(lines, "\n"))))[:16]
}

func TestTheComparisonNoticesOneMistake(t *testing.T) {
	t.Parallel()
	c := english(t, openptcg.Files(), config.OriginalImages)
	right := linesOf(c)
	at, _ := c.CardAt("base1-4")
	line := c.Sets().Len() + at
	charizard := c.Cards().At(at)
	changed := func(card jsonvalue.Value) []string {
		lines := slices.Clone(right)
		lines[line] = "card " + string(card.Append(nil))
		return lines
	}
	members := func() (all []jsonvalue.Member) {
		for key, value := range charizard.Members() {
			all = append(all, jsonvalue.Member{Key: key, Value: value})
		}
		return all
	}
	swapped := members()
	swapped[1], swapped[2] = swapped[2], swapped[1]
	for what, lines := range map[string][]string{
		"one changed letter":         changed(charizard.With("artist", jsonvalue.Text("Mitsuhiro Arite"))),
		"one swapped pair of fields": changed(jsonvalue.Object(swapped...)),
		"one missing correction":     linesOf(english(t, without(t, "corrections/me55.json", "me55-96"), config.OriginalImages)),
		"two swapped cards":          slices.Concat(right[:line], []string{right[line+1], right[line]}, right[line+2:]),
	} {
		found := differences(right, lines)
		if want := map[bool]int{true: 2, false: 1}[what == "two swapped cards"]; len(found) != want {
			t.Errorf("%s: %d differences, not %d: %.400s", what, len(found), want, found)
		}
		t.Logf("%s: %s", what, found)
	}
}

// without is the repository without the correction of one card.
func without(t *testing.T, file, card string) fs.FS {
	t.Helper()
	all := fstest.MapFS{}
	err := fs.WalkDir(openptcg.Files(), ".", func(name string, entry fs.DirEntry, err error) error {
		if err != nil || entry.IsDir() {
			return err
		}
		content, err := fs.ReadFile(openptcg.Files(), name)
		all[name] = &fstest.MapFile{Data: content}
		return err
	})
	if err != nil {
		t.Fatal(err)
	}
	corrections, err := jsonvalue.NewReader().Parse(file, all[file].Data)
	if err != nil || corrections.Get(card).Missing() {
		t.Fatalf("%s has no correction of %s: %v", file, card, err)
	}
	all[file] = &fstest.MapFile{Data: corrections.With(card, jsonvalue.Value{}).Append(nil)}
	return all
}

func BenchmarkLoad(b *testing.B) {
	for b.Loop() {
		english(b, openptcg.Files(), config.OriginalImages)
		japanese(b)
	}
}
