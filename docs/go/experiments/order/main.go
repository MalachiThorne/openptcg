// Does "length of the number, then the number" in front of x/text/collate give ICU's numeric order?
package main

import (
	"bytes"
	"encoding/json"
	"fmt"
	"os"
	"strings"
	"time"

	"golang.org/x/text/collate"
	"golang.org/x/text/language"
)

func digit(r rune) (byte, bool) {
	if r >= '0' && r <= '9' {
		return byte(r), true
	}
	if r >= '０' && r <= '９' {
		return byte(r-'０') + '0', true
	}
	return 0, false
}
func ready(s string) string {
	var b strings.Builder
	var run []byte
	flush := func(any bool) {
		if !any {
			return
		}
		d := bytes.TrimLeft(run, "0")
		n := len(d)
		for ; n >= 9; n -= 9 {
			b.WriteByte('9')
		}
		b.WriteByte(byte('0' + n))
		b.Write(d)
		run = run[:0]
	}
	in := false
	for _, r := range s {
		if d, ok := digit(r); ok {
			run = append(run, d)
			in = true
			continue
		}
		flush(in)
		in = false
		b.WriteRune(r)
	}
	flush(in)
	return b.String()
}
func main() {
	if len(os.Args) > 2 {
		fields()
		return
	}
	var sorted [][]any
	b, _ := os.ReadFile(os.Args[1] + "/sorted.json")
	json.Unmarshal(b, &sorted)
	c := collate.New(language.English)
	var buf collate.Buffer
	start := time.Now()
	keys := make([][]byte, len(sorted))
	size := 0
	for i, s := range sorted {
		keys[i] = bytes.Clone(c.KeyFromString(&buf, ready(s[0].(string))))
		size += len(keys[i])
		buf.Reset()
	}
	fmt.Println("keys for", len(keys), "strings in", time.Since(start), size/1e6, "MB")
	wrong, eq := 0, 0
	for i := 1; i < len(keys); i++ {
		got := bytes.Compare(keys[i-1], keys[i])
		if got > 0 {
			wrong++
			if wrong < 15 {
				fmt.Printf("  ICU: %.70q < %.70q\n", sorted[i-1][0], sorted[i][0])
			}
		} else if (got == 0) != (sorted[i][1].(float64) == 1) {
			eq++
			if eq < 8 {
				fmt.Printf("  equal? ICU %v Go %v: %.70q %.70q\n", sorted[i][1], got == 0, sorted[i-1][0], sorted[i][0])
			}
		}
	}
	fmt.Println("wrong order:", wrong, "wrong equality:", eq)
}
