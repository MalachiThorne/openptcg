// How much memory the proposed card store would take: every field as finished JSON text, plus folded words for searching. A rough floor, not a benchmark.
package main

import (
	"bufio"
	"encoding/json"
	"fmt"
	"os"
	"runtime"
	"time"
)

type member struct {
	key string
	val any
}

func tree(d *json.Decoder, names map[string]string) any {
	t, _ := d.Token()
	switch t := t.(type) {
	case json.Delim:
		if t == '[' {
			var a []any
			for d.More() {
				a = append(a, tree(d, names))
			}
			d.Token()
			return a
		}
		var o []member
		for d.More() {
			k, _ := d.Token()
			n, ok := names[k.(string)]
			if !ok {
				n = k.(string)
				names[n] = n
			}
			o = append(o, member{n, tree(d, names)})
		}
		d.Token()
		return o
	case string:
		if n, ok := names[t]; ok {
			return n
		}
		names[t] = t
		return t
	default:
		return t
	}
}
func main() {
	f, _ := os.Open(os.Args[1] + "/cards.jsonl")
	s := bufio.NewScanner(f)
	s.Buffer(nil, 1<<24)
	start := time.Now()
	var texts [][]byte
	var trees []any
	names := map[string]string{}
	for s.Scan() {
		b := append([]byte(nil), s.Bytes()...)
		texts = append(texts, b)
		trees = append(trees, tree(json.NewDecoder(bytesReader(b)), names))
	}
	took := time.Since(start)
	runtime.GC()
	var m runtime.MemStats
	runtime.ReadMemStats(&m)
	fmt.Println(len(texts), "English cards, tree and finished text:", m.HeapAlloc>>20, "MB in use, from the system", m.Sys>>20, "MB, read in", took.Round(time.Millisecond))
	runtime.KeepAlive(trees)
	runtime.KeepAlive(texts)
}
