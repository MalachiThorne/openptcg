// Package search reads the search language, finds, sorts and cuts.
package search

import (
	"errors"
	"fmt"
	"strings"
	"unicode/utf16"
	"unicode/utf8"

	"github.com/malachithorne/openptcg/internal/text"
)

// ErrBadQuery is wrapped by every error that is the visitor's mistake. It becomes a 400.
var ErrBadQuery = errors.New("bad search")

var errBadDate = fmt.Errorf("%w: write a date like 2020/12/31", ErrBadQuery)

// maxDepth is how many brackets and NOTs can be inside each other.
const maxDepth = 50

// Query is a search that was read and can be run. Only Parse makes one.
type Query struct{ root node }

// node is one of and, or, not and field.
type node interface{ isNode() }

type (
	and struct{ parts []node } // at least two
	or  struct{ parts []node } // at least two
	not struct{ part node }
	// field is a condition for everything that an item has at a path, such as "attacks.name".
	field struct {
		path  string
		match match
	}
)

func (and) isNode()   {}
func (or) isNode()    {}
func (not) isNode()   {}
func (field) isNode() {}

// match is one of words, exact and span.
type match interface{ isMatch() }

type (
	// words are looked for next to each other. Both can have the wildcards * and ?.
	words struct{ text text.Folded }
	exact struct{ text text.Folded }
	// span is from one end to the other. Ends of dates are already known to be well written.
	span struct{ from, to end }
	end  struct {
		value     text.Folded
		open      bool // written as *: then there is no value
		inclusive bool
	}
)

func (words) isMatch() {}
func (exact) isMatch() {}
func (span) isMatch()  {}

// Parse reads what was typed for the parameter q. docs/search.md explains the language.
func Parse(typed string) (Query, error) {
	p := parser{input: typed}
	root, err := p.either("")
	if err != nil {
		return Query{}, err
	}
	p.space()
	if p.at < len(p.input) {
		return Query{}, p.malformed()
	}
	return Query{root}, nil
}

// parser goes through the input once. Inside of name:(a b), the field of a and b is given to each step. No field has an empty name.
type parser struct {
	input     string
	at, depth int // at counts bytes
}

// malformed gives the place as the TypeScript version counts it, where an emoji has two characters.
func (p *parser) malformed() error {
	return fmt.Errorf("%w: malformed at position %d", ErrBadQuery, len(utf16.Encode([]rune(p.input[:p.at]))))
}

// next is the byte at the current place, and 0 at the end. All signs of the language are single bytes.
func (p *parser) next() byte {
	if p.at < len(p.input) {
		return p.input[p.at]
	}
	return 0
}

func (p *parser) space() {
	p.at = len(p.input) - len(strings.TrimLeftFunc(p.input[p.at:], text.IsSpace))
}

// take goes on after this sign, if it is the next one.
func (p *parser) take(sign byte) bool {
	if p.at < len(p.input) && p.input[p.at] == sign {
		p.at++
		return true
	}
	return false
}

func beginsWithSpace(s string) bool {
	c, _ := utf8.DecodeRuneInString(s)
	return text.IsSpace(c)
}

// isKeyword needs a space or a bracket after the word, so "order:1" does not begin with OR. Capitals do not matter.
func (p *parser) isKeyword(word string) bool {
	rest := p.input[p.at:]
	return len(rest) > len(word) && strings.EqualFold(rest[:len(word)], word) && (rest[len(word)] == '(' || beginsWithSpace(rest[len(word):]))
}

func (p *parser) keyword(word string) bool {
	p.space()
	if !p.isKeyword(word) {
		return false
	}
	p.at += len(word)
	return true
}

func (p *parser) either(within string) (node, error) {
	part, err := p.every(within)
	if err != nil {
		return nil, err
	}
	parts := []node{part}
	for p.keyword("OR") {
		if part, err = p.every(within); err != nil {
			return nil, err
		}
		parts = append(parts, part)
	}
	if len(parts) == 1 {
		return parts[0], nil
	}
	return or{parts}, nil
}

func (p *parser) every(within string) (node, error) {
	part, err := p.unary(within)
	if err != nil {
		return nil, err
	}
	parts := []node{part}
	for {
		p.space()
		if p.at == len(p.input) || p.next() == ')' || p.isKeyword("OR") {
			break
		}
		p.keyword("AND")
		if part, err = p.unary(within); err != nil {
			return nil, err
		}
		parts = append(parts, part)
	}
	if len(parts) == 1 {
		return parts[0], nil
	}
	return and{parts}, nil
}

func (p *parser) unary(within string) (node, error) {
	if p.keyword("NOT") || p.next() == '-' {
		p.take('-')
		if p.depth++; p.depth > maxDepth {
			return nil, p.malformed()
		}
		part, err := p.unary(within)
		p.depth--
		if err != nil {
			return nil, err
		}
		return not{part}, nil
	}
	p.take('+')
	whole := p.take('!')
	if p.next() == '(' {
		return p.group(within)
	}
	if path := pathBeforeColon(p.input[p.at:]); path != "" {
		p.at += len(path) + 1
		p.space()
		return p.value(path, whole)
	}
	if within == "" {
		return nil, p.malformed()
	}
	return p.value(within, whole)
}

// pathBeforeColon is "set.id" for "set.id:base1", and empty when it does not begin with the name of a field.
func pathBeforeColon(s string) string {
	afterName := false
	for i := range len(s) {
		switch c := s[i]; {
		case c == '_' || '0' <= c && c <= '9' || 'a' <= c && c <= 'z' || 'A' <= c && c <= 'Z':
			afterName = true
		case c == '.' && afterName:
			afterName = false
		case c == ':' && afterName:
			return s[:i]
		default:
			return ""
		}
	}
	return ""
}

func (p *parser) group(within string) (node, error) {
	p.at++
	if p.depth++; p.depth > maxDepth {
		return nil, p.malformed()
	}
	inner, err := p.either(within)
	if err != nil {
		return nil, err
	}
	p.space()
	if !p.take(')') {
		return nil, p.malformed()
	}
	p.depth--
	return inner, nil
}

func (p *parser) value(path string, whole bool) (node, error) {
	switch p.next() {
	case '(':
		return p.group(path)
	case '[', '{':
		return p.span(path, p.between)
	case '>', '<':
		return p.span(path, p.comparison)
	}
	typed, err := p.text()
	if err != nil {
		return nil, err
	}
	if whole {
		return field{path, exact{text.Fold(typed)}}, nil
	}
	return field{path, words{text.Fold(typed)}}, nil
}

// span refuses a badly written date here, so that the answer does not depend on which cards the search gets to.
func (p *parser) span(path string, read func() (span, error)) (node, error) {
	s, err := read()
	if err != nil {
		return nil, err
	}
	if isDateField(path) {
		for _, e := range []end{s.from, s.to} {
			if !e.open && !isDate(e.value.String()) {
				return nil, errBadDate
			}
		}
	}
	return field{path, s}, nil
}

func isDateField(path string) bool {
	name := path[strings.LastIndexByte(path, '.')+1:]
	return strings.EqualFold(name, "releaseDate") || strings.EqualFold(name, "updatedAt")
}

// isDate takes as much of a date as somebody wants to write, also with - and T. The T is small here, because the text is folded.
func isDate(s string) bool {
	switch strings.Map(func(c rune) rune {
		switch {
		case '0' <= c && c <= '9':
			return '9'
		case c == '-':
			return '/'
		case c == 't':
			return ' '
		}
		return c
	}, s) {
	case "9999", "9999/99", "9999/99/99", "9999/99/99 99:99", "9999/99/99 99:99:99":
		return true
	}
	return false
}

// between reads [60 TO 120].
func (p *parser) between() (span, error) {
	var s span
	var err error
	s.from.inclusive = p.next() == '['
	p.at++
	if err = p.end(&s.from); err != nil {
		return span{}, err
	}
	rest := strings.TrimLeftFunc(p.input[p.at:], text.IsSpace)
	after, found := strings.CutPrefix(rest, "TO")
	if len(rest) == len(p.input)-p.at || !found || !beginsWithSpace(after) {
		return span{}, p.malformed()
	}
	p.at = len(p.input) - len(after)
	if err = p.end(&s.to); err != nil {
		return span{}, err
	}
	p.space()
	s.to.inclusive = p.next() == ']'
	if !p.take(']') && !p.take('}') {
		return span{}, p.malformed()
	}
	return s, nil
}

// comparison reads >=300, which is a span with one end.
func (p *parser) comparison() (span, error) {
	above := p.next() == '>'
	p.at++
	limit := end{inclusive: p.take('=')}
	if err := p.end(&limit); err != nil {
		return span{}, err
	}
	open := end{open: true, inclusive: true}
	if above {
		return span{limit, open}, nil
	}
	return span{open, limit}, nil
}

// end reads one end of a span. Only without quotes does * mean that there is none.
func (p *parser) end(into *end) error {
	p.space()
	inQuotes := p.next() == '"'
	typed, err := p.text()
	if err != nil {
		return err
	}
	// Before folding, which would also make a star of one with an accent.
	if !inQuotes && typed == "*" {
		into.open = true
	} else {
		into.value = text.Fold(typed)
	}
	return nil
}

func (p *parser) text() (string, error) {
	if p.take('"') {
		return p.quoted()
	}
	return p.bare()
}

func (p *parser) quoted() (string, error) {
	typed := p.until(func(rest string) bool { return rest[0] == '"' })
	if !p.take('"') {
		return "", p.malformed()
	}
	return typed, nil
}

func (p *parser) bare() (string, error) {
	typed := p.until(func(rest string) bool {
		if rest[0] < utf8.RuneSelf {
			return strings.IndexByte("()\"[]{} \t\n\v\f\r", rest[0]) >= 0
		}
		return beginsWithSpace(rest)
	})
	if typed == "" {
		return "", p.malformed()
	}
	return typed, nil
}

// until reads up to where the text ends. A character after \ belongs to the text, whatever it is, and the \ does not. At the very end \ is a character like others.
func (p *parser) until(isEnd func(rest string) bool) string {
	start, escaped := p.at, strings.Builder{}
	for p.at < len(p.input) && !isEnd(p.input[p.at:]) {
		if p.next() == '\\' && p.at+1 < len(p.input) {
			escaped.WriteString(p.input[start:p.at])
			p.at++
			start = p.at
		}
		_, size := utf8.DecodeRuneInString(p.input[p.at:])
		p.at += size
	}
	if escaped.Len() == 0 {
		return p.input[start:p.at]
	}
	escaped.WriteString(p.input[start:p.at])
	return escaped.String()
}
