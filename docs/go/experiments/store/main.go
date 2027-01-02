// Throwaway. Which shape should the cards have in memory? Three candidates, one process each:
//
//	tree        a tree for each card, answers written from it
//	tree+text   the tree, and each card's finished text beside it
//	text        only the finished text; a field is read out of it when it is needed
//
// Usage: store <cards.jsonl> <tree|tree+text|text>
package main

import (
	"bufio"
	"bytes"
	"compress/gzip"
	"encoding/json/jsontext"
	"fmt"
	"hash/fnv"
	"io"
	"os"
	"runtime"
	"slices"
	"strings"
	"time"
)

type member struct {
	key string
	val any // string, float64, bool, nil, []any or []member
}

var names = map[string]string{}
var shared = map[string]any{}

func intern(s string) string {
	if n, ok := names[s]; ok {
		return n
	}
	s = strings.Clone(s)
	names[s] = s
	return s
}

func must[T any](v T, err error) T {
	if err != nil {
		panic(err)
	}
	return v
}

// parse reads one value. Equal lists and objects, such as the set in every card, exist once.
func parse(raw jsontext.Value) any {
	switch raw.Kind() {
	case '"':
		return intern(string(must(jsontext.AppendUnquote(nil, raw))))
	case '0':
		d := jsontext.NewDecoder(bytes.NewReader(raw))
		return must(must(d.ReadToken()).Float())
	case 't', 'f':
		return raw.Kind() == 't'
	case 'n':
		return nil
	}
	if v, ok := shared[string(raw)]; ok {
		return v
	}
	d := jsontext.NewDecoder(bytes.NewReader(raw), jsontext.AllowInvalidUTF8(true))
	open := must(d.ReadToken())
	var v any
	if open.Kind() == '[' {
		list := []any{}
		for d.PeekKind() != ']' {
			list = append(list, parse(must(d.ReadValue()).Clone()))
		}
		v = slices.Clip(list)
	} else {
		object := []member{}
		for d.PeekKind() != '}' {
			key := intern(must(d.ReadToken()).String())
			object = append(object, member{key, parse(must(d.ReadValue()).Clone())})
		}
		v = slices.Clip(object)
	}
	shared[string(raw)] = v
	return v
}

func write(b []byte, v any) []byte {
	switch v := v.(type) {
	case string:
		return must(jsontext.AppendQuote(b, v))
	case float64:
		return jsontext.AppendFloat(b, v, 64)
	case bool:
		return fmt.Append(b, v)
	case nil:
		return append(b, "null"...)
	case []any:
		b = append(b, '[')
		for i, x := range v {
			if i > 0 {
				b = append(b, ',')
			}
			b = write(b, x)
		}
		return append(b, ']')
	case []member:
		b = append(b, '{')
		for i, m := range v {
			if i > 0 {
				b = append(b, ',')
			}
			b = append(must(jsontext.AppendQuote(b, m.key)), ':')
			b = write(b, m.val)
		}
		return append(b, '}')
	}
	panic("unknown")
}

// at visits the values at a path, through lists, as valuesAt does today.
func at(v any, path []string, visit func(any)) {
	if list, ok := v.([]any); ok {
		for _, x := range list {
			at(x, path, visit)
		}
		return
	}
	if len(path) == 0 {
		visit(v)
		return
	}
	if object, ok := v.([]member); ok {
		for _, m := range object {
			if m.key == path[0] {
				at(m.val, path[1:], visit)
			}
		}
	}
}

// atText does the same straight from the text.
func atText(raw jsontext.Value, path []string, visit func(any)) {
	d := jsontext.NewDecoder(bytes.NewReader(raw))
	switch raw.Kind() {
	case '[':
		d.ReadToken()
		for d.PeekKind() != ']' {
			atText(must(d.ReadValue()).Clone(), path, visit)
		}
	case '{':
		if len(path) == 0 {
			return
		}
		d.ReadToken()
		for d.PeekKind() != '}' {
			if must(d.ReadToken()).String() == path[0] {
				atText(must(d.ReadValue()).Clone(), path[1:], visit)
			} else {
				d.SkipValue()
			}
		}
	default:
		if len(path) == 0 {
			visit(must(d.ReadToken()).String())
		}
	}
}

func mb() (uint64, uint64) {
	runtime.GC()
	runtime.GC()
	var m runtime.MemStats
	runtime.ReadMemStats(&m)
	return m.HeapAlloc >> 20, m.Sys >> 20
}

func median(n int, f func()) time.Duration {
	var all []time.Duration
	for range n {
		t := time.Now()
		f()
		all = append(all, time.Since(t))
	}
	slices.Sort(all)
	return all[n/2]
}

func main() {
	shape := os.Args[2]
	f := must(os.Open(os.Args[1]))
	lines := bufio.NewScanner(f)
	lines.Buffer(nil, 1<<24)
	var trees []any
	var texts [][]byte
	before, started := fnv.New64a(), time.Now()
	for lines.Scan() {
		before.Write(lines.Bytes())
		if shape != "text" {
			trees = append(trees, parse(jsontext.Value(lines.Bytes()).Clone()))
		}
		if shape != "tree" {
			texts = append(texts, bytes.Clone(lines.Bytes()))
		}
	}
	took := time.Since(started)
	names, shared = nil, nil
	heap, sys := mb()
	n := max(len(trees), len(texts))
	// The answer with 250 whole cards, from the middle.
	page := func(b []byte) []byte {
		for i := 9000; i < 9250; i++ {
			if shape == "tree" {
				b = write(b, trees[i])
			} else {
				b = append(b, texts[i]...)
			}
		}
		return b
	}
	buffer := make([]byte, 0, 4<<20)
	writing := median(51, func() { page(buffer[:0]) })
	body := page(nil)
	zipping := median(21, func() { z := gzip.NewWriter(io.Discard); z.Write(body); z.Close() })
	// A search in a field without a word list: every card is read.
	hits := 0
	scanning := median(5, func() {
		hits = 0
		for i := range n {
			path := []string{"attacks", "text"}
			visit := func(v any) {
				if s, ok := v.(string); ok && strings.Contains(s, "Flip a coin") {
					hits++
				}
			}
			if shape == "text" {
				atText(texts[i], path, visit)
			} else {
				at(trees[i], path, visit)
			}
		}
	})
	same := "not checked"
	if shape != "text" {
		after := fnv.New64a()
		for _, t := range trees {
			after.Write(write(nil, t))
		}
		same = fmt.Sprint(after.Sum64() == before.Sum64())
	}
	fmt.Printf("%-9s %d cards: %d MB in use, %d MB from the system, read in %v | 250 cards (%d KB): written in %v, gzip %v | read one field of all cards: %v, %d hits | every byte the same: %s\n",
		shape, n, heap, sys, took.Round(time.Millisecond), len(body)>>10, writing.Round(time.Microsecond), zipping.Round(10*time.Microsecond), scanning.Round(100*time.Microsecond), hits, same)
	runtime.KeepAlive(trees)
	runtime.KeepAlive(texts)
}
