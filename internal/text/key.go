package text

import (
	_ "embed"
	"strconv"
	"strings"
	"sync"
	"unicode"
	"unicode/utf8"

	"golang.org/x/text/collate"
	"golang.org/x/text/language"
)

// Key puts texts in the order of JavaScript's Intl.Collator('en', { numeric: true }) when its bytes are compared. Texts that count as equal have the same key.
type Key string

// Key is for a single text. For a list, Keys needs a fifth of the time.
func (f Folded) Key() Key { return Keys([]Folded{f})[0] }

// Keys makes the key of each text in a list, at the same place. Sort by them, and do not make them again for every comparison.
func Keys(list []Folded) []Key {
	rules, keys := collate.New(language.English), make([]Key, len(list))
	var buffer collate.Buffer
	for i, f := range list {
		keys[i] = Key(rules.KeyFromString(&buffer, sortable(f.s)))
		buffer.Reset()
	}
	return keys
}

// sortable prepares a text for Go's own rules of order, which are those of 2013. Three things have changed since, or are wrong in them:
// numbers, which its option "Numeric" gets wrong after zeros, the order of kanji, and “ and ”, which are now variants of ".
func sortable(s string) string {
	plain := true
	for i := range len(s) {
		if s[i] >= utf8.RuneSelf || '0' <= s[i] && s[i] <= '9' {
			plain = false
			break
		}
	}
	if plain {
		return s
	}
	ranks := kanjiRanks()
	var b strings.Builder
	b.Grow(len(s) + 8)
	var number []byte
	inNumber := false
	for _, c := range s {
		if c >= '０' && c <= '９' {
			c += '0' - '０'
		}
		if c >= '0' && c <= '9' {
			inNumber = true
			if c != '0' || len(number) > 0 {
				number = append(number, byte(c))
			}
			continue
		}
		if inNumber {
			writeNumber(&b, number)
			number, inNumber = number[:0], false
		}
		// A variant is the same letter with an accent: it only decides when everything else is equal. Folded text has no accents of its own.
		switch c {
		case '“':
			b.WriteString("\"\u0301")
			continue
		case '”':
			b.WriteString("\"\u0300")
			continue
		}
		// ①, ², ½ and 〇 come after all numbers and before all letters.
		if c == '〇' || c < '\u2500' && unicode.Is(unicode.No, c) {
			b.WriteByte('9')
		}
		if firstKanji <= c && c <= lastKanji && ranks[c-firstKanji] != 0 {
			c = rankedKanji + rune(ranks[c-firstKanji])
		}
		b.WriteRune(c)
	}
	if inNumber {
		writeNumber(&b, number)
	}
	return b.String()
}

// writeNumber puts how many digits there are in front of them, so that 10 comes after 9. Each 8 in front says that eight or more are still to come.
// No number begins with a 9, which is for other signs that count as digits.
func writeNumber(b *strings.Builder, digits []byte) {
	left := len(digits)
	for ; left >= 8; left -= 8 {
		b.WriteByte('8')
	}
	b.WriteByte('0' + byte(left))
	b.Write(digits)
}

const (
	firstKanji, lastKanji = '\u3400', '\uFA29'
	// Go sorts the rare kanji from here on by their numbers, after everything else. So a kanji takes the place of the one with its rank.
	rankedKanji = '\U00020000'
)

// kanjiInOrder is written by scripts/golden/order.ts, never by hand.
//
//go:embed kanji.txt
var kanjiInOrder string

// kanjiRanks says for each character from firstKanji on which place it has among the kanji, counted from 1. 0 is for those that are none.
var kanjiRanks = sync.OnceValue(func() *[lastKanji - firstKanji + 1]uint16 {
	ranks, rank := new([lastKanji - firstKanji + 1]uint16), uint16(0)
	for line := range strings.Lines(kanjiInOrder) {
		first, last, several := strings.Cut(strings.TrimSpace(line), "-")
		if !several {
			last = first
		}
		from, err := strconv.ParseUint(first, 16, 16)
		to, err2 := strconv.ParseUint(last, 16, 16)
		if err != nil || err2 != nil || from < firstKanji || to > lastKanji {
			panic("text: kanji.txt has a line that is no kanji: " + line)
		}
		for c := from; c <= to; c++ {
			rank++
			ranks[c-firstKanji] = rank
		}
	}
	return ranks
})
