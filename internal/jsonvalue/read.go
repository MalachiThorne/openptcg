package jsonvalue

import (
	"bytes"
	"encoding/json/jsontext"
	"errors"
	"fmt"
	"hash/maphash"
	"io"
	"slices"
	"strconv"
	"unicode/utf8"
)

// Reader stores equal texts, lists and objects once, over everything that it reads: the set in each of its cards, "Colorless", every weakness.
// That is why all cards need 43 MB without prices. Throw it away after loading, it remembers everything. Only one goroutine at a time may use it.
type Reader struct {
	seed    maphash.Seed
	texts   map[string]string
	lists   map[uint64][]*list
	objects map[uint64][]*object
	scratch []byte
}

func NewReader() *Reader {
	return &Reader{seed: maphash.MakeSeed(), texts: map[string]string{}, lists: map[uint64][]*list{}, objects: map[uint64][]*object{}}
}

// Parse reads one piece of JSON, with the same result as JSON.parse. The name of the file is for the error, which also says where in it the mistake is.
func (r *Reader) Parse(name string, text []byte) (Value, error) {
	// JavaScript takes the last of several members with the same name, and puts U+FFFD in the place of bytes that are no text.
	d := jsontext.NewDecoder(bytes.NewBuffer(text), jsontext.AllowDuplicateNames(true), jsontext.AllowInvalidUTF8(true))
	v, err := r.value(d)
	if err != nil {
		return Value{}, placed(name, text, err)
	}
	if rest := bytes.TrimLeft(text[d.InputOffset():], " \t\r\n"); len(rest) > 0 {
		return Value{}, placed(name, text, &jsontext.SyntacticError{ByteOffset: int64(len(text) - len(rest)), Err: errors.New("there is more after the end")})
	}
	return v, nil
}

// placed adds the place as an editor shows it: lines and letters, counted from 1.
func placed(name string, text []byte, err error) error {
	syntax, ok := errors.AsType[*jsontext.SyntacticError](err)
	if !ok {
		return fmt.Errorf("%s: %w", name, err)
	}
	within := ""
	if syntax.JSONPointer != "" {
		within = fmt.Sprintf(" (in %s)", syntax.JSONPointer)
	}
	before := text[:min(syntax.ByteOffset, int64(len(text)))]
	line := before[bytes.LastIndexByte(before, '\n')+1:]
	return fmt.Errorf("%s, line %d, letter %d%s: %w", name, bytes.Count(before, []byte("\n"))+1, utf8.RuneCount(line)+1, within, syntax.Err)
}

func (r *Reader) value(d *jsontext.Decoder) (Value, error) {
	switch d.PeekKind() {
	case '[':
		return r.list(d)
	case '{':
		return r.object(d)
	case '"':
		s, err := r.text(d)
		return Value{v: s}, err
	}
	token, err := d.ReadToken()
	if err != nil {
		if err == io.EOF {
			err = errors.New("the file is empty")
		}
		return Value{}, err
	}
	switch token.Kind() {
	case 'n':
		return Null(), nil
	case 't', 'f':
		return Bool(token.Bool()), nil
	case '0':
		// A number that is too large is Infinity in JavaScript too, and not a mistake.
		n, err := token.Float()
		if err != nil && !errors.Is(err, strconv.ErrRange) {
			return Value{}, err
		}
		return Number(n), nil
	}
	return Value{}, fmt.Errorf("%v is not the beginning of a value", token)
}

func (r *Reader) text(d *jsontext.Decoder) (string, error) {
	quoted, err := d.ReadValue()
	if err != nil {
		return "", err
	}
	// The one thing that can be wrong by now are bytes that are no text, and U+FFFD is already in their place.
	r.scratch, _ = jsontext.AppendUnquote(r.scratch[:0], quoted)
	if known, ok := r.texts[string(r.scratch)]; ok {
		return known, nil
	}
	s := string(r.scratch)
	r.texts[s] = s
	return s, nil
}

func (r *Reader) list(d *jsontext.Decoder) (Value, error) {
	if _, err := d.ReadToken(); err != nil {
		return Value{}, err
	}
	items := []Value{}
	for d.PeekKind() != ']' {
		item, err := r.value(d)
		if err != nil {
			return Value{}, err
		}
		items = append(items, item)
	}
	if _, err := d.ReadToken(); err != nil {
		return Value{}, err
	}
	var hash maphash.Hash
	hash.SetSeed(r.seed)
	for _, item := range items {
		maphash.WriteComparable(&hash, item.v)
	}
	key := hash.Sum64()
	for _, known := range r.lists[key] {
		if slices.EqualFunc(known.items, items, same) {
			return Value{v: known}, nil
		}
	}
	l := &list{slices.Clip(items)}
	r.lists[key] = append(r.lists[key], l)
	return Value{v: l}, nil
}

func (r *Reader) object(d *jsontext.Decoder) (Value, error) {
	if _, err := d.ReadToken(); err != nil {
		return Value{}, err
	}
	members := []Member{}
	for d.PeekKind() != '}' {
		key, err := r.text(d)
		if err != nil {
			return Value{}, err
		}
		value, err := r.value(d)
		if err != nil {
			return Value{}, err
		}
		members = append(members, Member{key, value})
	}
	if _, err := d.ReadToken(); err != nil {
		return Value{}, err
	}
	members = arrange(members)
	var hash maphash.Hash
	hash.SetSeed(r.seed)
	for _, m := range members {
		hash.WriteString(m.Key)
		maphash.WriteComparable(&hash, m.Value.v)
	}
	key := hash.Sum64()
	for _, known := range r.objects[key] {
		if slices.EqualFunc(known.members, members, func(a, b Member) bool { return a.Key == b.Key && same(a.Value, b.Value) }) {
			return Value{v: known}, nil
		}
	}
	o := &object{members}
	r.objects[key] = append(r.objects[key], o)
	return Value{v: o}, nil
}

// same is enough within one Reader: lists and objects below these are already stored once, so equal ones are in the same place.
func same(a, b Value) bool { return a.v == b.v }
