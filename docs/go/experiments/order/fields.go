package main

import (
	"bytes"
	"encoding/json"
	"fmt"
	"os"
	"sort"
	"strings"

	"golang.org/x/text/collate"
	"golang.org/x/text/language"
)

// Each field on its own: stock collate.Numeric, the number fix, and the number fix with kanji put in ICU's order.
func fields() {
	var all map[string][][]any
	b, _ := os.ReadFile(os.Args[1] + "/fields.json")
	json.Unmarshal(b, &all)
	var han string
	b, _ = os.ReadFile(os.Args[1] + "/han.json")
	json.Unmarshal(b, &han)
	rank := map[rune]rune{}
	n := rune(0x4e00)
	for _, r := range han {
		rank[r] = n
		n++
	}
	kanji := func(s string) string {
		return strings.Map(func(r rune) rune {
			if x, ok := rank[r]; ok {
				return x
			}
			return r
		}, s)
	}
	c, num := collate.New(language.English), collate.New(language.English, collate.Numeric)
	var buf collate.Buffer
	key := func(c *collate.Collator, s string) []byte { buf.Reset(); return bytes.Clone(c.KeyFromString(&buf, s)) }
	names := []string{}
	for k := range all {
		names = append(names, k)
	}
	sort.Strings(names)
	total := 0
	for _, f := range names {
		bad := [3]int{}
		for i := 1; i < len(all[f]); i++ {
			a, b, same := all[f][i-1][0].(string), all[f][i][0].(string), all[f][i][1].(float64) == 1
			for j, k := range [][2][]byte{{key(num, a), key(num, b)}, {key(c, ready(a)), key(c, ready(b))}, {key(c, kanji(ready(a))), key(c, kanji(ready(b)))}} {
				if got := bytes.Compare(k[0], k[1]); got > 0 || (got == 0) != same {
					bad[j]++
				}
			}
		}
		total += bad[2]
		if bad != [3]int{} {
			fmt.Println(f, "of", len(all[f]), "| stock numeric", bad[0], "| number fix", bad[1], "| number fix + kanji table", bad[2])
		}
	}
	fmt.Println(len(names), "fields; still wrong with both fixes:", total)
}
