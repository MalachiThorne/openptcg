// Package text treats letters, words and typed numbers as JavaScript does.
package text

import (
	"bytes"
	"strings"
	"unicode"
	"unicode/utf8"

	"golang.org/x/text/unicode/norm"
)

// Folded is text without accents and capitals. Only Fold makes it, so nobody compares folded with raw text. Equal ones are equal with ==.
type Folded struct{ s string }

func (f Folded) String() string { return f.s }

// Fold ignores accents and case. Two marks stay, because they make other letters in Japanese: ハ, バ and パ.
func Fold(s string) Folded {
	if isASCII(s) {
		return Folded{strings.ToLower(s)}
	}
	if folded, ok := foldCommon(s); ok {
		return Folded{folded}
	}
	return Folded{foldAny(s)}
}

// IsPartOf says whether f is somewhere in Fold(whole). Almost always it needs no memory for that, which counts when a search goes through the texts of all cards.
func (f Folded) IsPartOf(whole string) bool {
	var room [512]byte
	folded := room[:0]
	for i := 0; i < len(whole); i++ {
		c := whole[i]
		switch {
		case 'A' <= c && c <= 'Z':
			c += 'a' - 'A'
		case c < utf8.RuneSelf:
		case strings.HasPrefix(whole[i:], "é"):
			c = 'e'
			i += len("é") - 1
		case strings.HasPrefix(whole[i:], "’"):
			c = '\''
			i += len("’") - 1
		default:
			return strings.Contains(Fold(whole).s, f.s)
		}
		folded = append(folded, c)
	}
	return bytes.Contains(folded, []byte(f.s))
}

// foldCommon does the same as foldAny in a third of the time, for texts of which each letter can be folded by itself: almost all on cards.
// It gives up at every other letter, also at a mark that would join with the one before it.
func foldCommon(s string) (folded string, ok bool) {
	var b strings.Builder
	b.Grow(len(s))
	for _, c := range s {
		switch {
		case 'A' <= c && c <= 'Z':
			b.WriteByte(byte(c) + 'a' - 'A')
		case c < utf8.RuneSelf:
			b.WriteByte(byte(c))
		case c == 'é' || c == 'É':
			b.WriteByte('e')
		case c == '’' || c == '‘':
			b.WriteByte('\'')
		// Japanese without its marks: punctuation, hiragana and katakana, and the common kanji.
		case '\u3000' <= c && c <= '\u3029' || '\u3041' <= c && c <= '\u3096' || '\u309B' <= c && c <= '\u30FF' || '\u4E00' <= c && c <= '\u9FFF':
			b.WriteRune(c)
		default:
			return "", false
		}
	}
	return b.String(), true
}

func foldAny(s string) string {
	// Taken apart, a letter and its accents are characters of their own.
	apart := norm.NFD.String(s)
	kept := make([]byte, 0, len(apart))
	for _, c := range apart {
		switch {
		case c < utf8.RuneSelf:
			kept = append(kept, byte(c))
		case c == '’' || c == '‘':
			kept = append(kept, '\'')
		case c == '\u3099' || c == '\u309A' || !unicode.Is(unicode.M, c):
			kept = utf8.AppendRune(kept, c)
		}
	}
	return lower(string(norm.NFC.Bytes(kept)))
}

// lower knows that the Greek Σ has another small form at the end of a word, unlike strings.ToLower. The library golang.org/x/text/cases
// knows it too, but decides differently from JavaScript after 267 small raised letters such as ʰ.
func lower(s string) string {
	if !strings.ContainsRune(s, 'Σ') {
		return strings.ToLower(s)
	}
	var b strings.Builder
	for i, c := range s {
		if c == 'Σ' && endsWord(s[:i], s[i+len("Σ"):]) {
			b.WriteRune('ς')
		} else {
			b.WriteRune(unicode.ToLower(c))
		}
	}
	return b.String()
}

// endsWord looks for the nearest character on both sides that is not passed over, and asks whether it has a large and a small form.
func endsWord(before, after string) bool {
	last, _ := utf8.DecodeLastRuneInString(strings.TrimRightFunc(before, passedOver))
	next, _ := utf8.DecodeRuneInString(strings.TrimLeftFunc(after, passedOver))
	return hasCase(last) && !hasCase(next)
}

// passedOver is Case_Ignorable in Unicode: marks, raised letters, and signs that can stand within a word.
func passedOver(c rune) bool {
	return strings.ContainsRune("'.:\u00B7\u055F\u05F4\u2018\u2019\u2024\u2027\uFE13\uFE52\uFE55\uFF07\uFF0E\uFF1A", c) ||
		unicode.In(c, unicode.Mn, unicode.Me, unicode.Cf, unicode.Lm, unicode.Sk)
}

// hasCase is Cased in Unicode.
func hasCase(c rune) bool {
	return unicode.In(c, unicode.Lu, unicode.Ll, unicode.Lt, unicode.Other_Lowercase, unicode.Other_Uppercase)
}

func isASCII(s string) bool {
	for i := range len(s) {
		if s[i] >= utf8.RuneSelf {
			return false
		}
	}
	return true
}

type script byte

const (
	none script = iota
	katakana
	hiragana
	han
	otherLetter
)

func scriptOf(c rune) script {
	switch {
	case 'a' <= c && c <= 'z' || '0' <= c && c <= '9' || c == '\'' || 'A' <= c && c <= 'Z':
		return otherLetter
	case c < utf8.RuneSelf:
		return none
	case c == 'ー' || unicode.Is(unicode.Katakana, c):
		return katakana
	case unicode.Is(unicode.Hiragana, c):
		return hiragana
	case unicode.Is(unicode.Han, c):
		return han
	case unicode.IsLetter(c) || unicode.Is(unicode.N, c):
		return otherLetter
	}
	return none
}

// Words cuts at everything that is no letter and no digit. Japanese has no spaces, so a word also ends where the script changes:
// ロケット団のミュウツーex is ロケット, 団, の, ミュウツー and ex.
func (f Folded) Words() []string {
	var words []string
	start, before := 0, none
	for i, c := range f.s {
		now := scriptOf(c)
		if now == before {
			continue
		}
		if before != none {
			words = append(words, f.s[start:i])
		}
		start, before = i, now
	}
	if before != none {
		words = append(words, f.s[start:])
	}
	return words
}
