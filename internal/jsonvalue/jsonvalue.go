// Package jsonvalue holds JSON that keeps its order and is written as JavaScript writes it.
// A card is not a Go struct: then a field that nobody thought of would be lost, and the order of the others would change.
package jsonvalue

import (
	"cmp"
	"encoding/json/jsontext"
	"iter"
	"math"
	"slices"
	"strconv"
	"strings"
)

// Value is one piece of JSON. Nothing can change it, so many cards share one set and many requests share one card.
// The zero Value is "missing", which is not null, and neither is an empty text or list.
//
// Two values cannot be compared with ==. For lists and objects that would only say whether they are stored in the same place.
type Value struct {
	_ [0]func()
	v any // nil, null, bool, float64, string, *list or *object
}

type (
	null   struct{}
	list   struct{ items []Value }
	object struct{ members []Member }
)

// Member is one name of an object and what belongs to it.
type Member struct {
	Key   string
	Value Value
}

func Null() Value       { return Value{v: null{}} }
func Bool(b bool) Value { return Value{v: b} }

// Text puts U+FFFD in the place of bytes that are no text.
func Text(s string) Value { return Value{v: strings.ToValidUTF8(s, "\uFFFD")} }

// Number never keeps -0, because JavaScript writes it as 0.
func Number(n float64) Value { return Value{v: n + 0} }

// List writes null where a value is missing, as JavaScript does.
func List(items ...Value) Value {
	kept := make([]Value, len(items))
	for i, item := range items {
		if item.Missing() {
			item = Null()
		}
		kept[i] = item
	}
	return Value{v: &list{kept}}
}

// Object leaves out members without a value. Of several with the same name it keeps the last value, at the first place.
func Object(members ...Member) Value { return Value{v: &object{arrange(members)}} }

func (v Value) Missing() bool { return v.v == nil }

func (v Value) IsNull() bool {
	_, is := v.v.(null)
	return is
}

// IsList also knows an empty list, which Len and Items cannot tell from everything else.
func (v Value) IsList() bool {
	_, is := v.v.(*list)
	return is
}

func (v Value) Bool() (value, ok bool) {
	value, ok = v.v.(bool)
	return value, ok
}

func (v Value) Number() (float64, bool) {
	n, ok := v.v.(float64)
	return n, ok
}

func (v Value) Text() (string, bool) {
	s, ok := v.v.(string)
	return s, ok
}

// Len counts the items of a list or the members of an object. Everything else has none.
func (v Value) Len() int {
	switch v := v.v.(type) {
	case *list:
		return len(v.items)
	case *object:
		return len(v.members)
	}
	return 0
}

// Items goes through a list. Everything else has no items.
func (v Value) Items() iter.Seq[Value] {
	if l, ok := v.v.(*list); ok {
		return slices.Values(l.items)
	}
	return func(func(Value) bool) {}
}

// Members goes through an object in its order. Everything else has no members.
func (v Value) Members() iter.Seq2[string, Value] {
	return func(yield func(string, Value) bool) {
		if o, ok := v.v.(*object); ok {
			for _, m := range o.members {
				if !yield(m.Key, m.Value) {
					return
				}
			}
		}
	}
}

// Get is missing when v has no such member, or is no object. It looks at one member after the other, which is fastest for the few a card has.
// For an object with thousands, go through Members once.
func (v Value) Get(key string) Value {
	if o, ok := v.v.(*object); ok {
		for i := range o.members {
			if o.members[i].Key == key {
				return o.members[i].Value
			}
		}
	}
	return Value{}
}

// With returns a copy of an object with one more or one other member. Everything else is shared with the old one.
// A missing value takes the member away. Of anything that is not an object it makes a new one.
func (v Value) With(key string, to Value) Value {
	var members []Member
	if o, ok := v.v.(*object); ok {
		members = o.members
	}
	// arrange leaves no room behind the members, so append makes a copy.
	return Object(append(members, Member{key, to})...)
}

// Append writes the value behind b. A missing value writes nothing.
func (v Value) Append(b []byte) []byte {
	switch v := v.v.(type) {
	case nil:
		return b
	case null:
		return append(b, "null"...)
	case bool:
		return strconv.AppendBool(b, v)
	case float64:
		if math.IsInf(v, 0) || math.IsNaN(v) {
			return append(b, "null"...)
		}
		return jsontext.AppendFloat(b, v, 64)
	case string:
		return quote(b, v)
	case *list:
		b = append(b, '[')
		for i, item := range v.items {
			if i > 0 {
				b = append(b, ',')
			}
			b = item.Append(b)
		}
		return append(b, ']')
	case *object:
		b = append(b, '{')
		for i, m := range v.members {
			if i > 0 {
				b = append(b, ',')
			}
			b = append(quote(b, m.Key), ':')
			b = m.Value.Append(b)
		}
		return append(b, '}')
	}
	panic("jsonvalue: a kind of value that Append does not know")
}

func quote(b []byte, text string) []byte {
	b, err := jsontext.AppendQuote(b, text)
	if err != nil {
		panic("jsonvalue: a text that is not UTF-8: " + err.Error())
	}
	return b
}

// fewMembers is how many can be compared with each other faster than a map is made.
const fewMembers = 16

// arrange brings members into the order that JavaScript gives an object: first the names that are whole numbers, by size, then the others as they came.
func arrange(members []Member) []Member {
	kept := make([]Member, 0, len(members))
	var at map[string]int
	if len(members) > fewMembers {
		at = make(map[string]int, len(members))
	}
	numbers := false
	for _, m := range members {
		m.Key = strings.ToValidUTF8(m.Key, "\uFFFD")
		i, again := at[m.Key]
		if at == nil {
			i = slices.IndexFunc(kept, func(k Member) bool { return k.Key == m.Key })
			again = i >= 0
		}
		if again {
			kept[i].Value = m.Value
			continue
		}
		if at != nil {
			at[m.Key] = len(kept)
		}
		kept = append(kept, m)
		_, number := index(m.Key)
		numbers = numbers || number
	}
	kept = slices.DeleteFunc(kept, func(m Member) bool { return m.Value.Missing() })
	if numbers {
		slices.SortStableFunc(kept, func(a, b Member) int {
			x, isX := index(a.Key)
			y, isY := index(b.Key)
			switch {
			case isX && isY:
				return cmp.Compare(x, y)
			case isX:
				return -1
			case isY:
				return 1
			}
			return 0
		})
	}
	return slices.Clip(kept)
}

// index says whether JavaScript would take a name for a place in a list: 0 to 4294967294, without zeros in front.
func index(key string) (uint64, bool) {
	if key == "" || key[0] < '0' || key[0] > '9' || len(key) > 1 && key[0] == '0' {
		return 0, false
	}
	n, err := strconv.ParseUint(key, 10, 32)
	return n, err == nil && n < math.MaxUint32
}
