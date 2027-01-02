// A reader for TCGdex's card files, which are TypeScript: "const card: Card = { ... }".
// It knows plain data only. Anything that would have to be run is refused, and so is everything it does not know.
// Throwaway trial, but small enough to become the real thing.
package main

import (
	"fmt"
	"slices"
	"strconv"
	"strings"
	"unicode"
	"unicode/utf8"

	"encoding/json/jsontext"
)

type undefined struct{}
type member struct {
	key string
	val any
}
type object []member // string, float64, bool, nil, undefined, []any or object

type reader struct {
	src string
	at  int
}

type refusal string

func (r *reader) refuse(what string) {
	line := 1 + strings.Count(r.src[:min(r.at, len(r.src))], "\n")
	rest := r.src[min(r.at, len(r.src)):]
	panic(refusal(fmt.Sprintf("line %d: expected %s, found %.40q", line, what, rest)))
}

func read(src string) (value any, err error) {
	defer func() {
		if p := recover(); p != nil {
			why, ok := p.(refusal)
			if !ok {
				panic(p)
			}
			value, err = nil, fmt.Errorf("%s", string(why))
		}
	}()
	if !utf8.ValidString(src) {
		return nil, fmt.Errorf("not UTF-8")
	}
	r := &reader{src: strings.TrimPrefix(src, "\uFEFF")}
	return r.file(), nil
}

// file is: imports, one const with a value, "export default" and its name.
func (r *reader) file() any {
	for r.word("import") {
		r.word("type")
		if r.take("{") {
			for !r.take("}") {
				r.name()
				if !r.take(",") {
					r.need("}")
					break
				}
			}
		} else {
			r.name()
		}
		if !r.word("from") {
			r.refuse("from")
		}
		r.text()
		r.take(";")
	}
	r.word("export")
	if !r.word("const") {
		r.refuse("const")
	}
	name := r.name()
	if r.take(":") {
		r.typeName()
	}
	r.need("=")
	v := r.value(0)
	r.take(";")
	if r.word("export") {
		if !r.word("default") || r.name() != name {
			r.refuse("export default " + name)
		}
		r.take(";")
	}
	r.space()
	if r.at != len(r.src) {
		r.refuse("the end of the file")
	}
	return v
}

func (r *reader) typeName() {
	r.name()
	for r.take(".") {
		r.name()
	}
	for r.take("[") {
		r.need("]")
	}
}

func (r *reader) value(depth int) any {
	if depth > 50 {
		r.refuse("less nesting")
	}
	v := r.single(depth)
	for {
		end := r.at
		if r.take("+") {
			a, ok := v.(string)
			b, also := r.single(depth).(string)
			if !ok || !also {
				r.refuse("two texts around +")
			}
			v = a + b
			continue
		}
		// On a new line, "as" would begin something else.
		if r.sameLine(end) && (r.word("as") || r.word("satisfies")) {
			r.typeName()
			continue
		}
		return v
	}
}

// sameLine says whether the next thing stands on the line of what ended at end.
func (r *reader) sameLine(end int) bool {
	r.space()
	return !strings.ContainsAny(r.src[end:r.at], "\n\r\u2028\u2029")
}

func (r *reader) single(depth int) any {
	r.space()
	if r.at == len(r.src) {
		r.refuse("a value")
	}
	switch c := r.src[r.at]; {
	case c == '{':
		return r.object(depth)
	case c == '[':
		r.at++
		list := []any{}
		for !r.take("]") {
			list = append(list, r.value(depth+1))
			if !r.take(",") {
				r.need("]")
				break
			}
		}
		return list
	case c == '(':
		r.at++
		v := r.value(depth + 1)
		r.need(")")
		return v
	case c == '"' || c == '\'' || c == '`':
		return r.text()
	case c == '-':
		r.at++
		r.space()
		return -r.number()
	case c >= '0' && c <= '9' || c == '.':
		return r.number()
	}
	switch start := r.at; r.name() {
	case "true":
		return true
	case "false":
		return false
	case "null":
		return nil
	case "undefined":
		return undefined{}
	default:
		r.at = start
		r.refuse("plain data")
		return nil
	}
}

func (r *reader) object(depth int) any {
	r.need("{")
	o := object{}
	for !r.take("}") {
		r.space()
		quoted := r.at < len(r.src) && (r.src[r.at] == '"' || r.src[r.at] == '\'')
		var key string
		switch {
		case quoted:
			key = r.text()
		case r.at < len(r.src) && r.src[r.at] >= '0' && r.src[r.at] <= '9':
			key = string(jsontext.AppendFloat(nil, r.number(), 64))
		default:
			key = r.name()
		}
		if r.take(":") {
			if !r.pointer(key) {
				o = o.with(key, r.value(depth+1))
			}
		} else if quoted || key != "set" && key != "serie" {
			r.refuse("plain data")
		}
		if !r.take(",") {
			r.need("}")
			break
		}
	}
	return o
}

// pointer skips "set: Set" and "serie: Serie". They point at another file, which the folder already tells us.
func (r *reader) pointer(key string) bool {
	if key != "set" && key != "serie" {
		return false
	}
	r.space()
	start := r.at
	c, _ := utf8.DecodeRuneInString(r.src[r.at:])
	if !letter(c) || slices.Contains([]string{"true", "false", "null"}, r.name()) {
		r.at = start
		return false
	}
	r.space()
	if r.at < len(r.src) && (r.src[r.at] == ',' || r.src[r.at] == '}') {
		return true
	}
	r.at = start
	return false
}

// with puts numbers first and in order, as JavaScript does. The last of two equal keys wins, in the place of the first.
func (o object) with(key string, v any) object {
	for i := range o {
		if o[i].key == key {
			o[i].val = v
			return o
		}
	}
	if n, ok := index(key); ok {
		at := slices.IndexFunc(o, func(m member) bool { have, number := index(m.key); return !number || have > n })
		if at >= 0 {
			return slices.Insert(o, at, member{key, v})
		}
	}
	return append(o, member{key, v})
}

func index(key string) (uint64, bool) {
	n, err := strconv.ParseUint(key, 10, 32)
	return n, err == nil && n < 1<<32-1 && strconv.FormatUint(n, 10) == key
}

func (r *reader) number() float64 {
	start := r.at
	digits := func() int {
		from := r.at
		for r.at < len(r.src) && r.src[r.at] >= '0' && r.src[r.at] <= '9' {
			r.at++
		}
		return r.at - from
	}
	whole := digits()
	fraction := 0
	if r.at < len(r.src) && r.src[r.at] == '.' {
		r.at++
		fraction = digits()
	}
	text := r.src[start:r.at]
	next, _ := utf8.DecodeRuneInString(r.src[r.at:])
	// Other ways to write a number, such as 0x10, 1_000, 1e3 or 010, have never been used here.
	if whole+fraction == 0 || whole > 1 && text[0] == '0' || letter(next) && r.at < len(r.src) || next == '\\' {
		r.at = start
		r.refuse("a plain number")
	}
	n, err := strconv.ParseFloat(text, 64)
	if err != nil {
		r.refuse("a plain number")
	}
	return n
}

func (r *reader) text() string {
	r.space()
	if r.at == len(r.src) || !strings.ContainsRune("\"'`", rune(r.src[r.at])) {
		r.refuse("a text")
	}
	quote := r.src[r.at]
	r.at++
	var b strings.Builder
	for {
		if r.at >= len(r.src) {
			r.refuse("the end of a text")
		}
		c := r.src[r.at]
		switch {
		case c == quote:
			r.at++
			return b.String()
		case c == '\\':
			r.at++
			r.escape(&b)
			continue
		case quote != '`' && (c == '\n' || c == '\r'):
			r.refuse("the end of a text")
		case quote == '`' && strings.HasPrefix(r.src[r.at:], "${"):
			r.refuse("a text without ${")
		case quote == '`' && c == '\r':
			r.at++
			if !strings.HasPrefix(r.src[r.at:], "\n") {
				b.WriteByte('\n')
			}
			continue
		}
		b.WriteByte(c)
		r.at++
	}
}

func (r *reader) escape(b *strings.Builder) {
	c, size := utf8.DecodeRuneInString(r.src[r.at:])
	if size == 0 {
		r.refuse("the end of a text")
	}
	r.at += size
	switch c {
	case 'n':
		b.WriteByte('\n')
	case 't':
		b.WriteByte('\t')
	case 'r':
		b.WriteByte('\r')
	case 'b':
		b.WriteByte('\b')
	case 'f':
		b.WriteByte('\f')
	case 'v':
		b.WriteByte('\v')
	case '\r':
		if strings.HasPrefix(r.src[r.at:], "\n") {
			r.at++
		}
	case '\n', '\u2028', '\u2029':
	case 'u', 'x':
		end, skip := r.at+4, 0
		if c == 'x' {
			end = r.at + 2
		} else if strings.HasPrefix(r.src[r.at:], "{") {
			r.at++
			end, skip = r.at+max(strings.IndexByte(r.src[r.at:], '}'), 0), 1
		}
		n, err := strconv.ParseUint(r.src[r.at:min(end, len(r.src))], 16, 32)
		if err != nil || end > len(r.src) || !utf8.ValidRune(rune(n)) || n > unicode.MaxRune {
			r.refuse("a letter")
		}
		b.WriteRune(rune(n))
		r.at = end + skip
	default:
		if c >= '0' && c <= '9' {
			r.refuse("a letter")
		}
		b.WriteRune(c)
	}
}

func letter(c rune) bool { return c == '$' || c == '_' || c != utf8.RuneError && unicode.IsLetter(c) }

func (r *reader) name() string {
	r.space()
	start := r.at
	for r.at < len(r.src) {
		c, size := utf8.DecodeRuneInString(r.src[r.at:])
		if !letter(c) && (r.at == start || !unicode.IsDigit(c)) {
			break
		}
		r.at += size
	}
	if r.at == start {
		r.refuse("a name")
	}
	return r.src[start:r.at]
}

// word takes a whole word, and leaves everything as it is when another one is next.
func (r *reader) word(w string) bool {
	r.space()
	rest, ok := strings.CutPrefix(r.src[r.at:], w)
	next, _ := utf8.DecodeRuneInString(rest)
	if !ok || rest != "" && (letter(next) || unicode.IsDigit(next) || next == '\\') {
		return false
	}
	r.at += len(w)
	return true
}

func (r *reader) take(sign string) bool {
	r.space()
	if !strings.HasPrefix(r.src[r.at:], sign) {
		return false
	}
	r.at += len(sign)
	return true
}

func (r *reader) need(sign string) {
	if !r.take(sign) {
		r.refuse(sign)
	}
}

func (r *reader) space() {
	for r.at < len(r.src) {
		rest := r.src[r.at:]
		c, size := utf8.DecodeRuneInString(rest)
		switch {
		case strings.HasPrefix(rest, "//"):
			end := strings.IndexAny(rest, "\n\r\u2028\u2029")
			if end < 0 {
				end = len(rest)
			}
			r.at += end
		case strings.HasPrefix(rest, "/*"):
			end := strings.Index(rest, "*/")
			if end < 2 {
				r.refuse("the end of a comment")
			}
			r.at += end + 2
		case strings.ContainsRune(" \t\n\r\v\f\u00A0\uFEFF\u2028\u2029", c) || unicode.Is(unicode.Zs, c):
			r.at += size
		default:
			return
		}
	}
}

// write is JSON.stringify: missing things vanish from an object and are null in a list.
func write(b []byte, v any) []byte {
	switch v := v.(type) {
	case string:
		b, _ = jsontext.AppendQuote(b, v)
		return b
	case float64:
		if v == 0 {
			return append(b, '0')
		}
		return jsontext.AppendFloat(b, v, 64)
	case bool:
		return strconv.AppendBool(b, v)
	case []any:
		b = append(b, '[')
		for i, x := range v {
			if i > 0 {
				b = append(b, ',')
			}
			b = write(b, x)
		}
		return append(b, ']')
	case object:
		b = append(b, '{')
		first := true
		for _, m := range v {
			if m.val == (undefined{}) {
				continue
			}
			if !first {
				b = append(b, ',')
			}
			first = false
			b, _ = jsontext.AppendQuote(b, m.key)
			b = write(append(b, ':'), m.val)
		}
		return append(b, '}')
	}
	if text, ok := v.(interface{ finished() string }); ok {
		return append(b, text.finished()...)
	}
	return append(b, "null"...)
}
