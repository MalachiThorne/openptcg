package text

import (
	"bufio"
	"bytes"
	"encoding/json"
	"math"
	"os"
	"os/exec"
	"slices"
	"strconv"
	"strings"
	"testing"
	"unicode/utf8"
)

// fromNode asks a script in scripts/golden what today's code makes of text.
func fromNode(t testing.TB, script, what string) []byte {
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
	node := exec.Command("node", "scripts/golden/"+script+".ts", what)
	node.Dir = "../.."
	node.Stdout, node.Stderr = &out, &problems
	if err := node.Run(); err != nil {
		t.Fatalf("Node 24 has to say what is right: %v\n%s", err, problems.String())
	}
	return out.Bytes()
}

func golden(t testing.TB, file string) []string {
	t.Helper()
	text, err := os.ReadFile(file)
	if err != nil {
		t.Fatal(err)
	}
	return strings.Split(strings.TrimSuffix(string(text), "\n"), "\n")
}

func TestGoldenFilesAreWhatNodeSaysToday(t *testing.T) {
	for what, from := range map[string]struct{ script, file string }{
		"characters": {"text", "testdata/characters.txt"}, "numbers": {"text", "testdata/numbers.txt"}, "kanji": {"order", "kanji.txt"},
	} {
		t.Run(what, func(t *testing.T) {
			t.Parallel()
			kept, now := golden(t, from.file), strings.Split(strings.TrimSuffix(string(fromNode(t, from.script, what)), "\n"), "\n")
			if slices.Equal(kept, now) {
				return
			}
			at := 0
			for at < min(len(kept), len(now)) && kept[at] == now[at] {
				at++
			}
			line := func(lines []string) string { return strings.Join(lines[min(at, len(lines)):min(at+1, len(lines))], "") }
			t.Errorf("%s, line %d is %q, and Node says %q. To write it again: node scripts/golden/%s.ts", from.file, at+1, line(kept), line(now), from.script)
		})
	}
}

// span reads "41-5A +32": the characters that a line is about, and what it says about them.
func span(t *testing.T, line string) (first, last rune, what string) {
	t.Helper()
	between, what, _ := strings.Cut(line, " ")
	from, to, several := strings.Cut(between, "-")
	if !several {
		to = from
	}
	return character(t, from), character(t, to), what
}

func character(t *testing.T, hex string) rune {
	t.Helper()
	n, err := strconv.ParseInt(hex, 16, 32)
	if err != nil {
		t.Fatal(err)
	}
	return rune(n)
}

// folded is what a line of the golden file says that a character becomes.
func folded(t *testing.T, c rune, what string) string {
	t.Helper()
	switch {
	case what == "":
		return string(c)
	case what == "gone":
		return ""
	case what[0] == '+' || what[0] == '-':
		n, err := strconv.Atoi(what)
		if err != nil {
			t.Fatal(err)
		}
		return string(c + rune(n))
	}
	var b strings.Builder
	for _, hex := range strings.Fields(what) {
		b.WriteRune(character(t, hex))
	}
	return b.String()
}

// traits is what the function with this name in scripts/golden/text.ts says about a character.
func traits(c string) string {
	digits := []byte{}
	for _, before := range []string{"aア", "ア", "あ", "漢", "a", ""} {
		digits = append(digits, '0'+byte(len(Folded{before + c}.Words())))
	}
	yes := func(is bool) {
		if is {
			digits = append(digits, '1')
		} else {
			digits = append(digits, '0')
		}
	}
	for _, greek := range []string{"aΣ" + c, "aΣ" + c + "a", c + "Σ"} {
		yes(strings.ContainsRune(Fold(greek).String(), 'ς'))
	}
	first, _ := utf8.DecodeRuneInString(c)
	yes(IsSpace(first))
	return string(digits)
}

func TestAllCharacters(t *testing.T) {
	t.Parallel()
	becomes, behaves := map[rune]string{}, make([]string, utf8.MaxRune+1)
	part := 0
	for _, line := range golden(t, "testdata/characters.txt") {
		if line[0] == '#' {
			part++
			continue
		}
		first, last, what := span(t, line)
		for c := first; c <= last; c++ {
			if part == 1 {
				becomes[c] = what
			} else {
				behaves[c] = what
			}
		}
	}
	count, different := 0, 0
	for c := range rune(utf8.MaxRune + 1) {
		if !utf8.ValidRune(c) {
			continue
		}
		count++
		got, want := Fold(string(c)).String(), folded(t, c, becomes[c])
		does, should := traits(string(c)), behaves[c]
		if got != want || does != should {
			if different++; different <= 20 {
				t.Errorf("U+%04X: folded %q and behaves %s, want %q and %s", c, got, does, want, should)
			}
		}
	}
	if count != 1_112_064 || len(becomes) < 5000 {
		t.Errorf("%d characters, of which %d change", count, len(becomes))
	}
	if different > 0 {
		t.Errorf("%d characters are different", different)
	}
}

func TestAllTextsOnCards(t *testing.T) {
	t.Parallel()
	count, different := 0, 0
	lines := bufio.NewScanner(bytes.NewReader(fromNode(t, "text", "texts")))
	lines.Buffer(nil, 1<<20)
	for ; lines.Scan(); count++ {
		var want []string // the text, folded, and its words
		if err := json.Unmarshal(lines.Bytes(), &want); err != nil {
			t.Fatal(err)
		}
		got := Fold(want[0])
		if got.String() != want[1] || !slices.Equal(got.Words(), want[2:]) {
			if different++; different <= 5 {
				t.Errorf("%q\ngot  %q %q\nwant %q %q", want[0], got, got.Words(), want[1], want[2:])
			}
		}
	}
	if err := lines.Err(); err != nil {
		t.Fatal(err)
	}
	if count < 84_037 {
		t.Errorf("only %d texts", count)
	}
	t.Logf("%d texts, %d different", count, different)
}

// The short way is only right as long as it gives the same as the long one, wherever a letter stands.
func TestTheShortWayIsTheSame(t *testing.T) {
	t.Parallel()
	taken := 0
	for c := range rune(utf8.MaxRune + 1) {
		for _, around := range [][2]string{{"", ""}, {"A", "é"}, {"か", "\u3099"}, {"ハ", "ガ"}} {
			text := around[0] + string(c) + around[1]
			short, ok := foldCommon(text)
			if !ok {
				continue
			}
			taken++
			if long := foldAny(text); short != long {
				t.Errorf("%q: %q the short way, %q the long way", text, short, long)
			}
		}
	}
	if taken < 60_000 {
		t.Errorf("only %d texts went the short way", taken)
	}
}

func TestTypedNumbers(t *testing.T) {
	for _, line := range golden(t, "testdata/numbers.txt") {
		at := strings.LastIndexByte(line, ' ')
		var typed string
		if err := json.Unmarshal([]byte(line[:at]), &typed); err != nil {
			t.Fatal(err)
		}
		bits, err := strconv.ParseUint(line[at+1:], 16, 64)
		if err != nil {
			t.Fatal(err)
		}
		// The bits tell -0 from 0. Every NaN is the same to JavaScript.
		if got, want := JSNumber(typed), math.Float64frombits(bits); math.Float64bits(got) != bits && !(math.IsNaN(got) && math.IsNaN(want)) {
			t.Errorf("%q: got %v, want %v", typed, got, want)
		}
	}
}

func TestSpaces(t *testing.T) {
	for typed, want := range map[string]string{"\uFEFF a b\u3000\n": "a b", "\u0085a\u0085": "\u0085a\u0085", " \t ": "", "\u200Ba": "\u200Ba"} {
		if got := TrimSpace(typed); got != want {
			t.Errorf("%q: got %q, want %q", typed, got, want)
		}
	}
}

// The limit is what Node needs on the same day: node scripts/golden/text.ts speed
func BenchmarkFoldAllTexts(b *testing.B) {
	var texts []string
	for line := range bytes.Lines(fromNode(b, "text", "texts")) {
		var parts []string
		if err := json.Unmarshal(line, &parts); err != nil {
			b.Fatal(err)
		}
		texts = append(texts, parts[0])
	}
	b.ReportAllocs()
	for b.Loop() {
		for _, text := range texts {
			Fold(text)
		}
	}
}
