// Package jsonvalue holds JSON that keeps its order and is written as JavaScript writes it.
package jsonvalue

// Value is one piece of JSON and never changes. The zero Value is "missing", which is not null.
type Value struct{ v any }

type Member struct {
	Key   string
	Value Value
}

// Reader shares equal texts, lists and objects between everything it reads. It is thrown away after loading.
type Reader struct{}

func (r *Reader) Parse(text []byte) (Value, error) { panic("sketch") }

func Text(s string) Value               { panic("sketch") }
func Number(n float64) Value            { panic("sketch") }
func List(items ...Value) Value         { panic("sketch") }
func Object(members ...Member) Value    { panic("sketch") }
func (v Value) Missing() bool           { panic("sketch") }
func (v Value) Get(key string) Value    { panic("sketch") }
func (v Value) Members() []Member       { panic("sketch") }
func (v Value) Items() []Value          { panic("sketch") }
func (v Value) Text() (string, bool)    { panic("sketch") }
func (v Value) Number() (float64, bool) { panic("sketch") }

// With returns a copy with one more or one other member. Everything else is shared with the old one.
func (v Value) With(key string, to Value) Value { panic("sketch") }

// Append writes the value behind b.
func (v Value) Append(b []byte) []byte { panic("sketch") }
