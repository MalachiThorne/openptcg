// The whole of today's loadTcgdex: all sets and cards of one language, in the same order and form.
package main

import (
	"bytes"
	"fmt"
	"path"
	"slices"
	"strings"

	"golang.org/x/text/collate"
	"golang.org/x/text/language"
)

func (o object) get(key string) any {
	for _, m := range o {
		if m.key == key {
			return m.val
		}
	}
	return undefined{}
}

func (o object) text(keys ...string) string {
	var v any = o
	for _, k := range keys {
		inner, ok := v.(object)
		if !ok {
			return ""
		}
		v = inner.get(k)
	}
	s, _ := v.(string)
	return s
}

// numbered puts the count of digits in front of each number, as in ../order.
func numbered(s string) string {
	var b strings.Builder
	for i := 0; i < len(s); {
		if s[i] < '0' || s[i] > '9' {
			b.WriteByte(s[i])
			i++
			continue
		}
		end := i
		for end < len(s) && s[end] >= '0' && s[end] <= '9' {
			end++
		}
		digits := strings.TrimLeft(s[i:end], "0")
		fmt.Fprintf(&b, "%d%s", len(digits), digits)
		i = end
	}
	return b.String()
}

func sets(all []source, lang string) (map[string]string, int, error) {
	top := map[string]string{"en": "data", "ja": "data-asia"}[lang]
	files := map[string]object{}
	folders := map[string][]string{}
	for _, s := range all {
		if !strings.HasPrefix(s.path, top+"/") {
			continue
		}
		v, err := read(s.text)
		if err != nil {
			return nil, 0, fmt.Errorf("%s: %w", s.path, err)
		}
		files[s.path] = v.(object)
		folders[path.Dir(s.path)] = append(folders[path.Dir(s.path)], s.path)
	}
	order, out, count := collate.New(language.English), map[string]string{}, 0
	for _, serieFile := range folders[top] {
		folder := strings.TrimSuffix(serieFile, ".ts")
		serie := files[serieFile]
		if strings.Contains(path.Base(folder), "Pocket") || serie.text("name", lang) == "" {
			continue
		}
		for _, setFile := range folders[folder] {
			info := files[setFile]
			if info.text("name", lang) == "" {
				continue
			}
			type card struct {
				key  []byte
				card object
			}
			var cards []card
			list := folders[strings.TrimSuffix(setFile, ".ts")]
			for _, f := range list {
				c, number := files[f], strings.TrimSuffix(path.Base(f), ".ts")
				name := c.text("name", lang)
				if name == "" {
					continue
				}
				var buf collate.Buffer
				cards = append(cards, card{bytes.Clone(order.KeyFromString(&buf, numbered(number))), slices.Clone(c).with("number", number).with("name", name)})
			}
			slices.SortStableFunc(cards, func(a, b card) int { return bytes.Compare(a.key, b.key) })
			date := info.text("releaseDate")
			if date == "" {
				date = info.text("releaseDate", lang)
			}
			official := any(float64(len(list)))
			if c, ok := info.get("cardCount").(object); ok && c.get("official") != (undefined{}) {
				official = c.get("official")
			}
			code := info.get("tcgOnline")
			if c, ok := info.get("abbreviations").(object); ok && c.get("official") != (undefined{}) {
				code = c.get("official")
			}
			var group any = undefined{}
			if shops, ok := info.get("thirdParty").(object); ok {
				if n, ok := shops.get("tcgplayer").(float64); ok {
					group = n
				}
			}
			finished := []any{}
			for _, c := range cards {
				finished = append(finished, c.card)
			}
			count += len(cards)
			set := object{{"id", info.get("id")}, {"serie", serie.get("id")}, {"serieName", serie.text("name", lang)}, {"name", info.text("name", lang)}, {"releaseDate", strings.ReplaceAll(date, "-", "/")}, {"official", official}, {"code", code}, {"group", group}, {"cards", finished}}
			out[serie.text("id")+"/"+info.text("id")] = string(write(nil, set))
		}
	}
	return out, count, nil
}
