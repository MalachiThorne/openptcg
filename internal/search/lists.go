package search

import (
	"math"
	"strings"

	"github.com/malachithorne/openptcg/internal/cards"
	"github.com/malachithorne/openptcg/internal/jsonvalue"
	"github.com/malachithorne/openptcg/internal/text"
)

// listed are the fields people search by. Prices are left out because they change, and then these lists would have to be made again.
var listed = [...]string{"id", "name", "number", "hp", "supertype", "subtypes", "types", "rarity", "artist", "evolvesFrom", "nationalPokedexNumbers", "regulationMark", "convertedRetreatCost", "attacks.name", "abilities.name", "legalities.standard", "legalities.expanded", "set.id", "set.name", "set.series", "set.ptcgoCode", "set.releaseDate"}

// Lists find the few items that can fit a search, without reading all of them. They belong to one list of cards or sets, and hold places in it and no prices.
// So they stay good for a list with other prices at the same places. Nothing in them changes, so any number of searches may use them at once.
type Lists struct {
	items   int
	columns map[string]*column
}

// column is one field of every item.
type column struct {
	// values has each different value once: 33,000 cards have only some 50 kinds of HP.
	values []value
	// The values of item i are the places in values that stand in at[begin[i]:begin[i+1]].
	at, begin []int32
	// words says for each word which items have it, in their order.
	words map[string][]int32
}

// NewLists reads all items once.
func NewLists(items cards.List) *Lists {
	l := &Lists{items: items.Len(), columns: make(map[string]*column, len(listed))}
	for _, path := range listed {
		l.columns[path] = newColumn(items, path)
	}
	return l
}

func newColumn(items cards.List, path string) *column {
	c, names := &column{begin: make([]int32, 1, items.Len()+1)}, strings.Split(path, ".")
	known := map[string]int32{}
	var key []byte
	for _, item := range items.All() {
		walk(item, names, func(v jsonvalue.Value) bool {
			// As JSON, the text "60" is not the number 60.
			key = v.Append(key[:0])
			at, ok := known[string(key)]
			if !ok {
				at = int32(len(c.values))
				known[string(key)] = at
				c.values = append(c.values, read(v))
			}
			c.at = append(c.at, at)
			return true
		})
		c.begin = append(c.begin, int32(len(c.at)))
	}
	c.listWords()
	return c
}

// listWords goes through all items twice, first only to count. Then all lists fit exactly into one piece of memory.
func (c *column) listWords() {
	type list struct{ items, last int32 }
	counts, total := map[string]*list{}, int32(0)
	// each gives every word of an item once.
	each := func(do func(word string, l *list, item int32)) {
		for _, l := range counts {
			l.last = -1
		}
		for item := range int32(len(c.begin) - 1) {
			for _, v := range c.of(int(item)) {
				for _, word := range c.values[v].words {
					l := counts[word]
					if l == nil {
						l = &list{last: -1}
						counts[word] = l
					}
					if l.last != item {
						l.last = item
						do(word, l, item)
					}
				}
			}
		}
	}
	each(func(_ string, l *list, _ int32) { l.items++; total++ })
	all := make([]int32, total)
	c.words = make(map[string][]int32, len(counts))
	for word, l := range counts {
		c.words[word], all = all[:0:l.items], all[l.items:]
	}
	each(func(word string, _ *list, item int32) { c.words[word] = append(c.words[word], item) })
}

// of gives the places in values of what one item has.
func (c *column) of(item int) []int32 { return c.at[c.begin[item]:c.begin[item+1]] }

// walk goes through everything that is neither list nor object at a path, also within lists, until do says false. At the end of the path, an object counts with everything in it.
func walk(v jsonvalue.Value, names []string, do func(jsonvalue.Value) bool) bool {
	if v.Missing() || v.IsNull() {
		return true
	}
	if isSingle(v) {
		return len(names) > 0 || do(v)
	}
	// An object first, because most of a card is one. A list has no members to get.
	if len(names) > 0 {
		if inside := v.Get(names[0]); !inside.Missing() {
			return walk(inside, names[1:], do)
		}
	}
	for item := range v.Items() {
		if !walk(item, names, do) {
			return false
		}
	}
	if len(names) > 0 {
		return true
	}
	for _, member := range v.Members() {
		if !walk(member, nil, do) {
			return false
		}
	}
	return true
}

// isSingle is false for a list or an object, also for an empty one.
func isSingle(v jsonvalue.Value) bool {
	_, isText := v.Text()
	_, isNumber := v.Number()
	_, isBool := v.Bool()
	return isText || isNumber || isBool
}

// value is something on a card. What a search asks about it is worked out once, when it is first asked for. In lists, which many searches use at the same time, read has asked for everything.
type value struct {
	json jsonvalue.Value

	isFolded, isCut, isRead bool
	text                    text.Folded
	words                   []string
	kind                    kind
	// number is only for the kind number.
	number float64

	// answer is what the condition with the number askedBy has said last. Only for values without a word list.
	askedBy int
	answer  bool
}

func read(json jsonvalue.Value) value {
	v := value{json: json}
	v.cut()
	v.reads()
	return v
}

// raw is the value as JavaScript writes it.
func (v *value) raw() string {
	if s, ok := v.json.Text(); ok {
		return s
	}
	return string(v.json.Append(nil))
}

func (v *value) folded() text.Folded {
	if !v.isFolded {
		v.text, v.isFolded = text.Fold(v.raw()), true
	}
	return v.text
}

// cut gives the words.
func (v *value) cut() []string {
	if !v.isCut {
		v.words, v.isCut = v.folded().Words(), true
	}
	return v.words
}

// reads says as what a span reads the value, and the number if it is one.
func (v *value) reads() (kind, float64) {
	if !v.isRead {
		v.kind, v.number = kindOf(v.json)
		v.isRead = true
	}
	return v.kind, v.number
}

func kindOf(json jsonvalue.Value) (kind, float64) {
	if n, ok := json.Number(); ok {
		return number, n
	}
	s, ok := json.Text()
	if !ok {
		return almostNumber, 0
	}
	if n := text.JSNumber(s); !math.IsNaN(n) {
		if isPlainNumber(s) {
			return number, n
		}
		return almostNumber, 0
	}
	if beginsWithDate(s) {
		return date, 0
	}
	return other, 0
}

type kind byte

const (
	other kind = iota
	// number is written as a number, and may also be a text such as "60".
	number
	// almostNumber can be read as a number in JavaScript but is not written like one, such as "0x10", "" or true. No span of numbers has it.
	almostNumber
	date
)

// isPlainNumber allows digits, and digits behind a point.
func isPlainNumber(s string) bool {
	whole, part, point := strings.Cut(s, ".")
	return areDigits(whole) && (!point || areDigits(part))
}

func areDigits(s string) bool { return s != "" && strings.Trim(s, "0123456789") == "" }

// beginsWithDate is true for "2020/08/14" and whatever follows it.
func beginsWithDate(s string) bool {
	return len(s) >= 10 && s[4] == '/' && s[7] == '/' && areDigits(s[:4]) && areDigits(s[5:7]) && areDigits(s[8:10])
}
