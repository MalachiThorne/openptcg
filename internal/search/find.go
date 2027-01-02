package search

import (
	"context"
	"fmt"
	"math"
	"slices"
	"strings"
	"unicode/utf16"
	"unicode/utf8"

	"github.com/malachithorne/openptcg/internal/cards"
	"github.com/malachithorne/openptcg/internal/jsonvalue"
	"github.com/malachithorne/openptcg/internal/text"
)

var errTooSlow = fmt.Errorf("%w: it takes too long, use fewer or simpler terms", ErrBadQuery)

// Find gives the places of all items that fit, in their order. The lists have to be made from these items, or from the same with other prices. Without lists it reads every item.
// When ctx ends first, the error wraps ErrBadQuery: the search was too much work.
func Find(ctx context.Context, items cards.List, lists *Lists, q Query) ([]int, error) {
	if lists != nil && lists.items != items.Len() {
		panic(fmt.Sprintf("search: lists of %d items for %d", lists.items, items.Len()))
	}
	s := source{items, lists, newSeen()}
	fits := s.condition(q.root)
	var found []int
	try := func(nth, at int) error {
		if nth%32 == 0 && ctx.Err() != nil {
			return errTooSlow
		}
		ok, err := fits(at)
		if ok {
			found = append(found, at)
		}
		return err
	}
	if few, ok := s.candidates(q.root, &room{items.Len()}); ok {
		for nth, at := range few {
			if err := try(nth, int(at)); err != nil {
				return nil, err
			}
		}
		return found, nil
	}
	for at := range items.Len() {
		if err := try(at, at); err != nil {
			return nil, err
		}
	}
	return found, nil
}

// source is what a search looks at.
type source struct {
	items cards.List
	lists *Lists
	seen  *seen
}

func (s source) column(path string) *column {
	if s.lists == nil {
		return nil
	}
	return s.lists.columns[path]
}

// room is how many places may still be joined in one search, however it is nested. Beyond that, reading every item is faster.
type room struct{ left int }

// candidates gives, in order, every item that can fit and some that do not. ok is false when it could be any.
func (s source) candidates(n node, r *room) (found []int32, ok bool) {
	switch n := n.(type) {
	case field:
		c, wanted := s.column(n.path), plainText(n.match)
		if c == nil {
			return nil, false
		}
		for _, word := range wanted.Words() {
			found, ok = shorter(found, ok, c.words[word])
		}
		return found, ok
	case and:
		for _, part := range n.parts {
			if of, limited := s.candidates(part, r); limited {
				found, ok = shorter(found, ok, of)
			}
		}
		return found, ok
	case or:
		for _, part := range n.parts {
			of, limited := s.candidates(part, r)
			if !limited {
				return nil, false
			}
			if r.left -= len(of); r.left < 0 {
				return nil, false
			}
			found = append(found, of...)
		}
		slices.Sort(found)
		return slices.Compact(found), true
	}
	return nil, false
}

// plainText is what a value has to contain. It is empty when the words of a value do not decide: for a span and for wildcards.
func plainText(m match) text.Folded {
	var wanted text.Folded
	switch m := m.(type) {
	case words:
		wanted = m.text
	case exact:
		wanted = m.text
	}
	if hasWildcard(wanted) {
		return text.Folded{}
	}
	return wanted
}

func hasWildcard(t text.Folded) bool { return strings.ContainsAny(t.String(), "*?") }

func shorter(best []int32, ok bool, next []int32) ([]int32, bool) {
	if ok && len(best) <= len(next) {
		return best, true
	}
	return next, true
}

// condition says whether the item at a place fits. The one error is errBadDate. Parse refuses a badly written date in the fields that are named like a date. In any other, it shows only when the value turns out to be one.
type condition func(at int) (bool, error)

func (s source) condition(n node) condition {
	switch n := n.(type) {
	case not:
		inner := s.condition(n.part)
		return func(at int) (bool, error) {
			ok, err := inner(at)
			return !ok && err == nil, err
		}
	case and:
		return s.several(n.parts, false)
	case or:
		if path, t := anyOfWords(n.parts); t != nil {
			return s.has(path, t)
		}
		return s.several(n.parts, true)
	case field:
		return s.has(n.path, testOf(n.match))
	}
	panic(fmt.Sprintf("search: a part that Find does not know: %T", n))
}

// several asks one part after the other, and stops at the first that says enough.
func (s source) several(parts []node, enough bool) condition {
	all := make([]condition, len(parts))
	for i, part := range parts {
		all[i] = s.condition(part)
	}
	return func(at int) (bool, error) {
		for _, fits := range all {
			if ok, err := fits(at); err != nil || ok == enough {
				return ok, err
			}
		}
		return !enough, nil
	}
}

// has says whether any value at the path passes the test.
func (s source) has(path string, t test) condition {
	if c := s.column(path); c != nil {
		return func(at int) (bool, error) {
			for _, v := range c.of(at) {
				if ok, err := t.passes(&c.values[v]); ok || err != nil {
					return ok, err
				}
			}
			return false, nil
		}
	}
	r := s.seen.reader(s.items, path)
	s.seen.conditions++
	me := s.seen.conditions
	return func(at int) (bool, error) {
		for _, v := range r.of(at) {
			// Most searches have one condition for a text, and then its answer is still there when the text comes again.
			if v.askedBy != me {
				ok, err := t.passes(v)
				if err != nil {
					return false, err
				}
				v.askedBy, v.answer = me, ok
			}
			if v.answer {
				return true, nil
			}
		}
		return false, nil
	}
}

// seen is what one search knows about values without a word list. Visitors can write hundreds of conditions for one field, and then each card is read only once for all of them.
type seen struct {
	readers map[string]*reader
	// texts has each different text once: of 32,000 attacks, only 10,000 are different.
	texts map[string]*value
	block []value
	// room is for how many more bytes texts may keep. Otherwise a visitor could fill the server's memory.
	room int
	// conditions counts them, so that each has a number from 1 on.
	conditions int
}

// maxSeen is enough for the texts of all attacks.
const maxSeen = 8 << 20

func newSeen() *seen {
	return &seen{readers: map[string]*reader{}, texts: map[string]*value{}, room: maxSeen}
}

// reader has the values that one item has at a path.
type reader struct {
	items  cards.List
	names  []string
	at     int
	values []*value
	add    func(jsonvalue.Value) bool
}

func (s *seen) reader(items cards.List, path string) *reader {
	r := s.readers[path]
	if r == nil {
		r = &reader{items: items, names: strings.Split(path, "."), at: -1}
		r.add = func(json jsonvalue.Value) bool {
			r.values = append(r.values, s.value(json))
			return true
		}
		s.readers[path] = r
	}
	return r
}

func (r *reader) of(at int) []*value {
	if r.at != at {
		r.at, r.values = at, r.values[:0]
		walk(r.items.At(at), r.names, r.add)
	}
	return r.values
}

func (s *seen) value(json jsonvalue.Value) *value {
	typed, isText := json.Text()
	if v := s.texts[typed]; isText && v != nil {
		return v
	}
	// Made one by one, they would stand all over the memory, and a search looks at them again and again.
	if len(s.block) == 0 {
		s.block = make([]value, 64)
	}
	v := &s.block[0]
	s.block = s.block[1:]
	v.json = json
	// Cut into words, a text needs about four times its length, and there is something for the value itself.
	if needs := 4*len(typed) + 200; isText && s.room >= needs {
		s.texts[typed] = v
		s.room -= needs
	}
	return v
}

// test says whether one value fits.
type test interface {
	passes(v *value) (bool, error)
}

func testOf(m match) test {
	switch m := m.(type) {
	case exact:
		if !hasWildcard(m.text) {
			return wholeText{m.text}
		}
		return &wildcard{pattern: wide(nil, m.text.String())}
	case words:
		if hasWildcard(m.text) {
			return &wildcard{pattern: wide(nil, m.text.String()), alsoWords: true}
		}
		if inside := m.text.Words(); len(inside) > 0 {
			return wordsInARow{inside, m.text.String(), strings.Contains(m.text.String(), "-")}
		}
		return wholeText{m.text}
	case span:
		return newWithin(m)
	}
	panic(fmt.Sprintf("search: a condition that Find does not know: %T", m))
}

type wholeText struct{ wanted text.Folded }

func (t wholeText) passes(v *value) (bool, error) { return v.folded() == t.wanted, nil }

type wordsInARow struct {
	wanted []string // at least one
	typed  string
	// hyphenated means that "venusaur-ex" is the name with a hyphen, and not "Venusaur ex".
	hyphenated bool
}

func (t wordsInARow) passes(v *value) (bool, error) {
	folded := v.folded()
	if t.hyphenated && !strings.Contains(folded.String(), t.typed) {
		return false, nil
	}
	// Cutting a long text into words takes longer than to see that one of them is not in it.
	if !v.isCut && !strings.Contains(folded.String(), t.wanted[0]) {
		return false, nil
	}
	has := v.cut()
	for from := 0; from+len(t.wanted) <= len(has); from++ {
		if slices.Equal(has[from:from+len(t.wanted)], t.wanted) {
			return true, nil
		}
	}
	return false, nil
}

// anyWords is for whole decks that apps look up with "id:a OR id:b OR ...". Each value is compared with the few that begin with one of its words, and not with all.
type anyWords map[string][]wordsInARow

// anyOfWords gives nothing when the parts are about different fields, or when one of them is not about words.
func anyOfWords(parts []node) (path string, _ test) {
	all := anyWords{}
	for i, part := range parts {
		f, ok := part.(field)
		if !ok || i > 0 && f.path != path {
			return "", nil
		}
		path = f.path
		m, ok := f.match.(words)
		if !ok {
			return "", nil
		}
		t, ok := testOf(m).(wordsInARow)
		if !ok {
			return "", nil
		}
		all[t.wanted[0]] = append(all[t.wanted[0]], t)
	}
	return path, all
}

func (t anyWords) passes(v *value) (bool, error) {
	for _, word := range v.cut() {
		for _, one := range t[word] {
			if ok, err := one.passes(v); ok || err != nil {
				return ok, err
			}
		}
	}
	return false, nil
}

// wildcard has its own text to write into, so it belongs to one search.
type wildcard struct {
	pattern   []uint16
	alsoWords bool
	text      []uint16
}

func (t *wildcard) passes(v *value) (bool, error) {
	folded := v.folded()
	if t.fits(folded.String()) {
		return true, nil
	}
	return t.alsoWords && slices.ContainsFunc(v.cut(), t.fits), nil
}

// fits tries again from the last star only, so no pattern can take much longer than others. No visitor's text becomes a regular expression.
func (t *wildcard) fits(s string) bool {
	t.text = wide(t.text[:0], s)
	p, at, star, resume := 0, 0, -1, 0
	for at < len(t.text) {
		switch {
		case p < len(t.pattern) && t.pattern[p] == '*':
			star, resume = p, at
			p++
		case p < len(t.pattern) && (t.pattern[p] == '?' || t.pattern[p] == t.text[at]):
			p++
			at++
		case star >= 0:
			resume++
			p, at = star+1, resume
		default:
			return false
		}
	}
	for p < len(t.pattern) && t.pattern[p] == '*' {
		p++
	}
	return p == len(t.pattern)
}

// wide writes text as JavaScript counts it, where an emoji is two characters and needs two question marks.
func wide(into []uint16, s string) []uint16 {
	for _, c := range s {
		into = utf16.AppendRune(into, c)
	}
	return into
}

// within is a span that is ready to compare with.
type within struct {
	span
	everything bool
	// numbers says that both ends can be read as numbers. Then other values do not count, apart from dates.
	numbers   bool
	low, high float64
	// noDates is set when an end is no date. That matters only when the value is a date.
	noDates        bool
	earliest, last string
}

func newWithin(s span) within {
	t := within{span: s, everything: s.from.open && s.to.open, numbers: true, low: math.Inf(-1), high: math.Inf(1)}
	for _, side := range []struct {
		end
		number *float64
		date   *string
	}{{s.from, &t.low, &t.earliest}, {s.to, &t.high, &t.last}} {
		if side.open {
			continue
		}
		typed := side.value.String()
		if n := text.JSNumber(typed); typed == "" || math.IsNaN(n) || math.IsInf(n, 0) {
			t.numbers = false
		} else {
			*side.number = n
		}
		if isDate(typed) {
			*side.date = strings.Replace(strings.ReplaceAll(typed, "-", "/"), "t", " ", 1)
		} else {
			t.noDates = true
		}
	}
	return t
}

func (t within) passes(v *value) (bool, error) {
	if t.everything {
		return true, nil
	}
	reads, n := v.reads()
	switch {
	case t.numbers && reads == number:
		return (t.from.open || n > t.low || t.from.inclusive && n == t.low) && (t.to.open || n < t.high || t.to.inclusive && n == t.high), nil
	case t.numbers && reads == almostNumber:
		return false, nil
	case reads == date:
		if t.noDates {
			return false, errBadDate
		}
		// Only as much of the date is compared as the end has, so all of 2020 counts as "2020".
		s := v.raw()
		return t.has(s[:min(len(s), len(t.earliest))], s[:min(len(s), len(t.last))], t.earliest, t.last), nil
	case t.numbers:
		return false, nil
	}
	s := v.folded().String()
	return t.has(s, s, t.from.value.String(), t.to.value.String()), nil
}

// has compares what stands at the beginning and at the end with the ends of the span.
func (t within) has(start, stop, low, high string) bool {
	above, below := compareAsJS(start, low), compareAsJS(stop, high)
	return (t.from.open || above > 0 || t.from.inclusive && above == 0) && (t.to.open || below < 0 || t.to.inclusive && below == 0)
}

// compareAsJS is the order of < in JavaScript, which is that of UTF-16: there an emoji comes before "ﬁ" and the other letters from U+E000 on.
func compareAsJS(a, b string) int {
	same := 0
	for same < min(len(a), len(b)) && a[same] == b[same] {
		same++
	}
	for same > 0 && same < len(a) && !utf8.RuneStart(a[same]) {
		same--
	}
	x, _ := utf8.DecodeRuneInString(a[same:])
	y, _ := utf8.DecodeRuneInString(b[same:])
	if (x > 0xFFFF) != (y > 0xFFFF) && min(x, y) >= 0xE000 && a[same:] != "" && b[same:] != "" {
		return strings.Compare(b[same:], a[same:])
	}
	return strings.Compare(a[same:], b[same:])
}
