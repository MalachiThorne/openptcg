package main

import (
	"encoding/json"
	"fmt"
	"os"
	"slices"
	"strings"
	"unicode"

	"golang.org/x/text/cases"
	"golang.org/x/text/collate"
	"golang.org/x/text/language"
	"golang.org/x/text/unicode/norm"
)

var toLower = strings.ToLower

func fold(s string) string {
	var b strings.Builder
	for _, r := range norm.NFD.String(s) {
		if unicode.Is(unicode.M, r) && r != 0x3099 && r != 0x309A {
			continue
		}
		if r == '’' || r == '‘' {
			r = '\''
		}
		b.WriteRune(r)
	}
	return toLower(norm.NFC.String(b.String()))
}
func class(r rune) int {
	switch {
	case r == 'ー' || unicode.Is(unicode.Katakana, r):
		return 1
	case unicode.Is(unicode.Hiragana, r):
		return 2
	case unicode.Is(unicode.Han, r):
		return 3
	case r == '\'' || unicode.IsLetter(r) || unicode.Is(unicode.N, r):
		return 4
	}
	return 0
}
func words(s string) []string {
	out := []string{}
	start, last := 0, 0
	for i, r := range s {
		if c := class(r); c != last {
			if last != 0 {
				out = append(out, s[start:i])
			}
			start, last = i, c
		}
	}
	if last != 0 {
		out = append(out, s[start:])
	}
	return out
}
func read(name string, to any) {
	b, err := os.ReadFile(os.Args[1] + "/" + name)
	if err != nil {
		panic(err)
	}
	if err := json.Unmarshal(b, to); err != nil {
		panic(err)
	}
}

func main() {
	fmt.Println("Go unicode", unicode.Version, "norm", norm.Version, "collate CLDR", collate.CLDRVersion)
	var points [][]any
	read("points.json", &points)
	for _, lower := range []string{"strings.ToLower", "cases.Lower"} {
		if lower == "cases.Lower" {
			c := cases.Lower(language.Und)
			toLower = c.String
		}
		bad := map[string][]string{}
		for _, p := range points {
			r := rune(p[0].(float64))
			c := string(r)
			if fold(c) != p[1].(string) {
				bad["fold"] = append(bad["fold"], fmt.Sprintf("%X", r))
			}
			if fold("Σ"+c) != p[2].(string) {
				bad["fold after Σ"] = append(bad["fold after Σ"], fmt.Sprintf("%X", r))
			}
			w := ""
			for _, pre := range []string{"aア", "ア", "あ", "漢", "a", ""} {
				w += fmt.Sprint(len(words(pre + c)))
			}
			if w != p[3].(string) {
				bad["words"] = append(bad["words"], fmt.Sprintf("%X", r))
			}
			if s := p[4].(float64) == 1; s != unicode.IsSpace(r) {
				bad["space"] = append(bad["space"], fmt.Sprintf("%X", r))
			}
		}
		for k, v := range bad {
			fmt.Println(lower, k, len(v), v[:min(len(v), 12)], "...", v[max(0, len(v)-3):])
		}
	}
	toLower = strings.ToLower
	var all [][]any
	read("strings.json", &all)
	nf, nw := 0, 0
	for _, s := range all {
		f := fold(s[0].(string))
		if f != s[1].(string) {
			nf++
		}
		w := []string{}
		for _, x := range s[2].([]any) {
			w = append(w, x.(string))
		}
		if !slices.Equal(w, words(f)) {
			nw++
			if nw < 4 {
				fmt.Printf("words %q\n %q\n", words(f), w)
			}
		}
	}
	fmt.Println("card strings:", len(all), "fold differs:", nf, "words differ:", nw)
	var sorted [][]any
	read("sorted.json", &sorted)
	for _, o := range []struct {
		n string
		o []collate.Option
	}{{"numeric", []collate.Option{collate.Numeric}}, {"plain", nil}} {
		c := collate.New(language.English, o.o...)
		wrong, eq := 0, 0
		var show []string
		for i := 1; i < len(sorted); i++ {
			a, b := sorted[i-1][0].(string), sorted[i][0].(string)
			got := c.CompareString(a, b)
			if got > 0 {
				wrong++
				if len(a) < 60 && len(b) < 60 && len(show) < 14 {
					show = append(show, fmt.Sprintf("  ICU: %q < %q, Go the other way", a, b))
				}
			} else if (got == 0) != (sorted[i][1].(float64) == 1) {
				eq++
				if eq < 5 && len(a) < 60 {
					show = append(show, fmt.Sprintf("  equal? ICU %v Go %v %q %q", sorted[i][1], got == 0, a, b))
				}
			}
		}
		fmt.Println("x/text/collate", o.n, "neighbours in another order:", wrong, "equality differs:", eq, "of", len(sorted))
		fmt.Println(strings.Join(show, "\n"))
	}
}
