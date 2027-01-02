// Package jsonvalue holds JSON that keeps its order and is written as JavaScript writes it.
package jsonvalue

import "iter"

// Value is one piece of JSON and never changes. The zero Value is "missing", which is not null.
type Value struct{ v any }

type Member struct {
	Key   string
	Value Value
}

// Reader shares equal texts, lists and objects between everything it reads. It is thrown away after loading.
type Reader struct{}

func NewReader() *Reader { panic("sketch") }

// Parse needs the name of the file only for its error, which says where in the file the mistake is.
func (r *Reader) Parse(name string, text []byte) (Value, error) { panic("sketch") }

func Null() Value                                 { panic("sketch") }
func Bool(b bool) Value                           { panic("sketch") }
func Text(s string) Value                         { panic("sketch") }
func Number(n float64) Value                      { panic("sketch") }
func List(items ...Value) Value                   { panic("sketch") }
func Object(members ...Member) Value              { panic("sketch") }
func (v Value) Missing() bool                     { panic("sketch") }
func (v Value) IsNull() bool                      { panic("sketch") }
func (v Value) Len() int                          { panic("sketch") }
func (v Value) IsList() bool                      { panic("sketch") }
func (v Value) Get(key string) Value              { panic("sketch") }
func (v Value) Members() iter.Seq2[string, Value] { panic("sketch") }
func (v Value) Items() iter.Seq[Value]            { panic("sketch") }
func (v Value) Bool() (value, ok bool)            { panic("sketch") }
func (v Value) Text() (string, bool)              { panic("sketch") }
func (v Value) Number() (float64, bool)           { panic("sketch") }

// With returns a copy with one more or one other member, or without it when the value is missing. Everything else is shared with the old one.
func (v Value) With(key string, to Value) Value { panic("sketch") }

// Append writes the value behind b.
func (v Value) Append(b []byte) []byte { panic("sketch") }
