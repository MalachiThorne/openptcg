package main

import (
	"encoding/json"
	"fmt"
	"net/url"
	"os"
	"reflect"
	"strings"
	"unicode/utf8"

	"golang.org/x/text/encoding/unicode"
)

func hex(c byte) int { return strings.IndexByte("0123456789abcdef", c|0x20) }
func decode(s string, plus bool) (out string, malformed bool) {
	b := make([]byte, 0, len(s))
	for i := 0; i < len(s); i++ {
		if s[i] == '%' {
			if i+2 < len(s) && isHex(s[i+1]) && isHex(s[i+2]) {
				b = append(b, byte(hex(s[i+1])<<4|hex(s[i+2])))
				i += 2
				continue
			}
			malformed = true
		}
		if plus && s[i] == '+' {
			b = append(b, ' ')
			continue
		}
		b = append(b, s[i])
	}
	return string(b), malformed
}
func isHex(c byte) bool { return c >= '0' && c <= '9' || c|0x20 >= 'a' && c|0x20 <= 'f' }

// What new URL() and decodeURIComponent do with an address that starts with one slash.
func read(a string) any {
	a, _, _ = strings.Cut(a, "#")
	path, query, _ := strings.Cut(a, "?")
	var segs []string
	for _, s := range strings.Split(strings.ReplaceAll(path, `\`, "/"), "/")[1:] {
		switch strings.ReplaceAll(strings.ToLower(s), "%2e", ".") {
		case ".":
			continue
		case "..":
			if len(segs) > 0 {
				segs = segs[:len(segs)-1]
			}
			continue
		}
		segs = append(segs, s)
	}
	names := []any{}
	for _, s := range segs {
		if s == "" {
			continue
		}
		d, bad := decode(s, false)
		if bad || !utf8.ValidString(d) {
			return "URIError"
		}
		names = append(names, d)
	}
	params := []any{}
	utf := unicode.UTF8.NewDecoder()
	for _, p := range strings.Split(query, "&") {
		if p == "" {
			continue
		}
		k, v, _ := strings.Cut(p, "=")
		k, _ = decode(k, true)
		v, _ = decode(v, true)
		k, _ = utf.String(k)
		v, _ = utf.String(v)
		params = append(params, []any{k, v})
	}
	return []any{names, params}
}
func stock(a string) any {
	u, err := url.ParseRequestURI(a)
	if err != nil {
		return "URIError"
	}
	names := []any{}
	for _, s := range strings.Split(u.Path, "/") {
		if s != "" {
			names = append(names, s)
		}
	}
	params := map[string][]string(u.Query())
	return []any{names, params}
}
func main() {
	b, _ := os.ReadFile(os.Args[1] + "/addresses.json")
	var rows [][]any
	json.Unmarshal(b, &rows)
	bad, stockPath, stockQuery := 0, 0, 0
	for _, r := range rows {
		a := r[0].(string)
		if got := read(a); !reflect.DeepEqual(got, r[1]) {
			bad++
			if bad < 12 {
				fmt.Printf("%q\n  JS %q\n  Go %q\n", a, r[1], got)
			}
		}
		s, ok := stock(a).([]any)
		js, ok2 := r[1].([]any)
		if ok != ok2 || ok && !reflect.DeepEqual(s[0], js[0]) {
			stockPath++
		} else if ok {
			want := map[string][]string{}
			for _, p := range js[1].([]any) {
				kv := p.([]any)
				want[kv[0].(string)] = append(want[kv[0].(string)], kv[1].(string))
			}
			if !reflect.DeepEqual(want, s[1]) {
				stockQuery++
			}
		}
	}
	fmt.Println(len(rows), "addresses. Own reader differs:", bad, "| net/url path differs:", stockPath, "| only its query differs:", stockQuery)
}
