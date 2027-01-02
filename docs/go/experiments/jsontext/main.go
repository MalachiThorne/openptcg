// Does the standard library's new jsontext write cards, characters and numbers as JavaScript does, with the keys in their order?
package main

import (
	"bufio"
	"bytes"
	"encoding/json"
	"encoding/json/jsontext"
	"fmt"
	"io"
	"math"
	"os"
	"strconv"
	"strings"
)

func copyThrough(line []byte) string {
	var out bytes.Buffer
	d, e := jsontext.NewDecoder(bytes.NewReader(line)), jsontext.NewEncoder(&out)
	for {
		t, err := d.ReadToken()
		if err == io.EOF {
			break
		}
		if err == nil {
			err = e.WriteToken(t)
		}
		if err != nil {
			return err.Error()
		}
	}
	return strings.TrimSuffix(out.String(), "\n")
}
func main() {
	f, _ := os.Open(os.Args[1] + "/cards.jsonl")
	s := bufio.NewScanner(f)
	s.Buffer(nil, 1<<24)
	n, bad := 0, 0
	for s.Scan() {
		n++
		if copyThrough(s.Bytes()) != s.Text() {
			bad++
		}
	}
	fmt.Println(n, "cards, different bytes:", bad)
	var units []string
	b, _ := os.ReadFile(os.Args[1] + "/units.json")
	json.Unmarshal(b, &units)
	wrong := []string{}
	for i, want := range units {
		if i >= 0xd800 && i < 0xe000 {
			continue
		}
		if got, err := jsontext.AppendQuote(nil, string(rune(i))); err != nil || string(got) != want {
			wrong = append(wrong, fmt.Sprintf("U+%04X JS %q Go %q", i, want, got))
		}
	}
	fmt.Println("characters written differently:", len(wrong), wrong)
	var numbers [][]string
	b, _ = os.ReadFile(os.Args[1] + "/numbers.json")
	json.Unmarshal(b, &numbers)
	off := 0
	for _, x := range numbers {
		bits, _ := strconv.ParseUint(x[0], 10, 64)
		if got := jsontext.Float(math.Float64frombits(bits)).String(); got != x[1] {
			off++
			if off < 4 {
				fmt.Println("  number JS", x[1], "Go", got)
			}
		}
	}
	fmt.Println(len(numbers), "numbers, different:", off)
	fmt.Println("399.90 and 1.0 passed on as they are written:", copyThrough([]byte(`[399.90,1.0]`)))
}
