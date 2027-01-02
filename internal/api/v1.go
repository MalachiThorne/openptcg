package api

import (
	"context"
	"fmt"
	"math"
	"net/http"
	"slices"
	"strconv"
	"strings"

	"github.com/malachithorne/openptcg/internal/answers"
	"github.com/malachithorne/openptcg/internal/cards"
	"github.com/malachithorne/openptcg/internal/jsonvalue"
	"github.com/malachithorne/openptcg/internal/search"
	"github.com/malachithorne/openptcg/internal/text"
)

// The older version of the API. It was deprecated years ago, but apps still call it, so the same shapes are made from the cards of version 2.

const mostInV1 = 1000

// v1Field is a field of version 1, and where version 2 has it. A missing value and an empty list are left out.
type v1Field struct {
	name string
	of   func(item jsonvalue.Value) jsonvalue.Value
}

// at finds a field by the names on the way to it.
func at(path ...string) func(jsonvalue.Value) jsonvalue.Value {
	return func(v jsonvalue.Value) jsonvalue.Value {
		for _, name := range path {
			v = v.Get(name)
		}
		return v
	}
}

// The fields in the order of the answer. They are the filters, too.
var v1Card = []v1Field{
	{"id", at("id")}, {"name", at("name")}, {"nationalPokedexNumber", firstOf("nationalPokedexNumbers")}, {"imageUrl", at("images", "small")}, {"imageUrlHiRes", at("images", "large")},
	{"types", at("types")}, {"supertype", at("supertype")}, {"subtype", v1Subtype}, {"evolvesFrom", at("evolvesFrom")}, {"ability", firstOf("abilities")}, {"ancientTrait", at("ancientTrait")},
	{"level", at("level")}, {"hp", at("hp")}, {"retreatCost", at("retreatCost")}, {"convertedRetreatCost", at("convertedRetreatCost")}, {"number", at("number")}, {"artist", at("artist")}, {"rarity", at("rarity")},
	{"series", at("set", "series")}, {"set", at("set", "name")}, {"setCode", at("set", "id")}, {"text", at("rules")}, {"attacks", at("attacks")}, {"resistances", at("resistances")}, {"weaknesses", at("weaknesses")},
}

var v1Set = []v1Field{
	{"code", at("id")}, {"ptcgoCode", at("ptcgoCode")}, {"name", at("name")}, {"series", at("series")}, {"totalCards", at("total")},
	{"standardLegal", isLegal("standard")}, {"expandedLegal", isLegal("expanded")},
	{"releaseDate", v1Date("releaseDate")}, {"symbolUrl", at("images", "symbol")}, {"logoUrl", at("images", "logo")}, {"updatedAt", v1Date("updatedAt")},
}

func firstOf(name string) func(jsonvalue.Value) jsonvalue.Value {
	return func(card jsonvalue.Value) jsonvalue.Value {
		for first := range card.Get(name).Items() {
			return first
		}
		return jsonvalue.Value{}
	}
}

// v1Subtype picks one of several: "MEGA" for Mega Evolutions and the stage for Pokémon Star, otherwise the last, which says the most.
func v1Subtype(card jsonvalue.Value) jsonvalue.Value {
	var last, lastButStar jsonvalue.Value
	for subtype := range card.Get("subtypes").Items() {
		last = subtype
		switch name, _ := subtype.Text(); name {
		case "MEGA":
			return subtype
		case "Star":
		default:
			lastButStar = subtype
		}
	}
	if lastButStar.Missing() {
		return last
	}
	return lastButStar
}

func isLegal(format string) func(jsonvalue.Value) jsonvalue.Value {
	return func(set jsonvalue.Value) jsonvalue.Value {
		legality, _ := set.Get("legalities").Get(format).Text()
		return jsonvalue.Bool(legality == "Legal")
	}
}

// v1Date puts the month first: "2020/08/14 09:35:00" becomes "08/14/2020 09:35:00".
func v1Date(name string) func(jsonvalue.Value) jsonvalue.Value {
	return func(set jsonvalue.Value) jsonvalue.Value {
		date, _ := set.Get(name).Text()
		parts := strings.SplitN(date, "/", 3)
		if len(parts) < 3 {
			return set.Get(name)
		}
		time := strings.TrimLeft(parts[2], "0123456789")
		return jsonvalue.Text(parts[1] + "/" + strings.TrimSuffix(parts[2], time) + "/" + parts[0] + time)
	}
}

func inV1(fields []v1Field, item jsonvalue.Value) jsonvalue.Value {
	members := make([]jsonvalue.Member, 0, len(fields))
	for _, f := range fields {
		if value := f.of(item); !isEmptyList(value) {
			members = append(members, jsonvalue.Member{Key: f.name, Value: value})
		}
	}
	return jsonvalue.Object(members...)
}

func isEmptyList(v jsonvalue.Value) bool { return v.IsList() && v.Len() == 0 }

// reads adds the values that a filter looks at to a list.
type reads func(item jsonvalue.Value, to []jsonvalue.Value) []jsonvalue.Value

// each reads a field, and of a list each item: one that fits is enough.
func each(of func(jsonvalue.Value) jsonvalue.Value) reads {
	return func(item jsonvalue.Value, to []jsonvalue.Value) []jsonvalue.Value {
		value := of(item)
		if value.IsList() {
			return slices.AppendSeq(to, value.Items())
		}
		if !value.Missing() {
			to = append(to, value)
		}
		return to
	}
}

// inside reads one field of each object in a list. An object without it counts as "undefined", which a visitor can search for.
func inside(list, name string) reads {
	return func(card jsonvalue.Value, to []jsonvalue.Value) []jsonvalue.Value {
		for one := range card.Get(list).Items() {
			to = append(to, one.Get(name))
		}
		return to
	}
}

func ofAbility(name string) reads {
	return each(func(card jsonvalue.Value) jsonvalue.Value { return firstOf("abilities")(card).Get(name) })
}

// v1Filters are the filters of each kind of item by their names: its fields, and for cards some that look inside of them.
var v1CardFilters, v1SetFilters = filtersOf(v1Card, map[string]reads{
	"contains":     containedIn,
	"attackDamage": inside("attacks", "damage"),
	"attackName":   inside("attacks", "name"),
	"attackText":   inside("attacks", "text"),
	"attackCost":   energies,
	"abilityName":  ofAbility("name"),
	"abilityText":  ofAbility("text"),
	"abilityType":  ofAbility("type"),
	"weaknesses":   inside("weaknesses", "type"),
	"resistances":  inside("resistances", "type"),
}), filtersOf(v1Set, nil)

func filtersOf(fields []v1Field, more map[string]reads) map[string]reads {
	filters := map[string]reads{}
	for _, f := range fields {
		filters[f.name] = each(f.of)
	}
	for name, read := range more {
		filters[name] = read
	}
	return filters
}

// containedIn reads the names of what a card has.
func containedIn(card jsonvalue.Value, to []jsonvalue.Value) []jsonvalue.Value {
	for _, f := range v1Card {
		switch f.name {
		case "ability", "ancientTrait", "text", "attacks", "weaknesses", "resistances":
			if value := f.of(card); !value.Missing() && !isEmptyList(value) {
				to = append(to, jsonvalue.Text(f.name))
			}
		}
	}
	return to
}

func energies(card jsonvalue.Value, to []jsonvalue.Value) []jsonvalue.Value {
	for attack := range card.Get("attacks").Items() {
		to = slices.AppendSeq(to, attack.Get("cost").Items())
	}
	return to
}

// wholeInV1 are the filters that want the whole value. For all others a part is enough.
var wholeInV1 = map[string]bool{
	"id": true, "code": true, "setCode": true, "number": true, "supertype": true, "subtype": true, "rarity": true, "nationalPokedexNumber": true, "hp": true,
	"retreatCost": true, "convertedRetreatCost": true, "ptcgoCode": true, "standardLegal": true, "expandedLegal": true,
}

// wanted is one piece of what a visitor wrote behind a filter: a text, or a bound such as "gte100".
type wanted struct {
	text  text.Folded
	limit func(float64) bool // nil for a text
}

func readWanted(typed string) wanted {
	w := wanted{text: text.Fold(typed)}
	sign := strings.TrimRight(typed, "0123456789")
	if sign == typed {
		return w
	}
	n := text.JSNumber(typed[len(sign):])
	switch sign {
	case "gt":
		w.limit = func(have float64) bool { return have > n }
	case "gte":
		w.limit = func(have float64) bool { return have >= n }
	case "lt":
		w.limit = func(have float64) bool { return have < n }
	case "lte":
		w.limit = func(have float64) bool { return have <= n }
	}
	return w
}

// filterV1 makes the test for one filter. "a|b" means either and "a,b" both. A filter for the whole value takes both signs as either.
// The test keeps its room from item to item, so only one search may use it.
func filterV1(name, typed string, filters map[string]reads) func(jsonvalue.Value) bool {
	read, known := filters[name]
	if !known {
		read = func(_ jsonvalue.Value, to []jsonvalue.Value) []jsonvalue.Value { return to }
	}
	whole := wholeInV1[name]
	either := whole || strings.Contains(typed, "|")
	isSign := func(c rune) bool { return c == '|' || c == ',' && (whole || !either) }
	var pieces []wanted
	for begin := 0; begin <= len(typed); {
		end := strings.IndexFunc(typed[begin:], isSign)
		if end < 0 {
			end = len(typed) - begin
		}
		pieces = append(pieces, readWanted(typed[begin:begin+end]))
		begin += end + 1
	}
	var raw []jsonvalue.Value
	var values []v1Value
	return func(item jsonvalue.Value) bool {
		raw, values = read(item, raw[:0]), values[:0]
		for _, v := range raw {
			values = append(values, v1Value{raw: v})
		}
		for _, w := range pieces {
			if w.fitsOne(values, whole, len(pieces) > 1) == either {
				return either
			}
		}
		return !either
	}
}

// fitsOne says whether one of the values fits, as a whole or in a part.
func (w wanted) fitsOne(values []v1Value, whole, hasMore bool) bool {
	if whole && w.limit == nil && len(values) == 0 {
		// "hp=|" finds what has no HP.
		return w.text == text.Folded{}
	}
	for i := range values {
		v := &values[i]
		switch {
		case w.limit != nil:
			if n, ok := v.number(); ok && w.limit(n) {
				return true
			}
		case whole:
			// A null counts as a field that is not there.
			var have text.Folded
			if !v.raw.IsNull() {
				have = v.folded()
			}
			if have == w.text {
				return true
			}
		case hasMore:
			if strings.Contains(v.folded().String(), w.text.String()) {
				return true
			}
		// For a single piece, this needs no memory.
		case w.text.IsPartOf(textInV1(v.raw)):
			return true
		}
	}
	return false
}

// v1Value is a value that a filter looks at. It is folded and read as a number once, however many pieces the filter has.
type v1Value struct {
	raw                          jsonvalue.Value
	text                         text.Folded
	n                            float64
	isFolded, isRead, hasANumber bool
}

func (v *v1Value) folded() text.Folded {
	if !v.isFolded {
		v.text, v.isFolded = text.Fold(textInV1(v.raw)), true
	}
	return v.text
}

func (v *v1Value) number() (n float64, ok bool) {
	if !v.isRead {
		v.n, v.hasANumber = numberInV1(v.raw)
		v.isRead = true
	}
	return v.n, v.hasANumber
}

// textInV1 writes a value as JavaScript's String does. No list is in a list here.
func textInV1(v jsonvalue.Value) string {
	if s, ok := v.Text(); ok {
		return s
	}
	if v.Missing() {
		return "undefined"
	}
	if v.IsNull() {
		return "null"
	}
	if _, isNumber := v.Number(); isNumber {
		return string(v.Append(nil))
	}
	if b, isBool := v.Bool(); isBool {
		return strconv.FormatBool(b)
	}
	return "[object Object]"
}

// numberInV1 reads a value as JavaScript's Number does. An empty text is no number here.
func numberInV1(v jsonvalue.Value) (float64, bool) {
	n, ok := v.Number()
	if s, isText := v.Text(); isText && s != "" {
		n, ok = text.JSNumber(s), true
	}
	if b, isBool := v.Bool(); isBool {
		ok = true
		if b {
			n = 1
		}
	}
	return n, (ok || v.IsNull()) && !math.IsNaN(n) && !math.IsInf(n, 0)
}

// listV1 answers a search in all cards or sets. Pages that make no sense count as the first, and sizes as the usual one.
func listV1(ctx context.Context, key string, items cards.List, fields []v1Field, filters map[string]reads, p Params, usualSize int) (answers.Answer, error) {
	page, size := wholeNumber(p.first("page"), 1), int(min(mostInV1, wholeNumber(p.first("pageSize"), usualSize)))
	var tests []func(jsonvalue.Value) bool
	for _, param := range p {
		if param.Name != "page" && param.Name != "pageSize" && param.Value != "" {
			tests = append(tests, filterV1(param.Name, param.Value, filters))
		}
	}
	var data []jsonvalue.Value
	total, begin := 0, (page-1)*float64(size)
	for i, item := range items.All() {
		if i%32 == 0 && ctx.Err() != nil {
			return answers.Answer{}, fmt.Errorf("%w: it takes too long, use fewer or simpler filters", search.ErrBadQuery)
		}
		if !fitsAll(tests, item) {
			continue
		}
		if float64(total) >= begin && len(data) < size {
			data = append(data, inV1(fields, item))
		}
		total++
	}
	answer := good(jsonvalue.Member{Key: key, Value: jsonvalue.List(data...)})
	answer.Header.Set("Page-Size", strconv.Itoa(size))
	answer.Header.Set("Count", strconv.Itoa(len(data)))
	answer.Header.Set("Total-Count", strconv.Itoa(total))
	answer.Header.Set("Access-Control-Expose-Headers", "Page-Size, Count, Total-Count")
	return answer, nil
}

func fitsAll(tests []func(jsonvalue.Value) bool, item jsonvalue.Value) bool {
	for _, fits := range tests {
		if !fits(item) {
			return false
		}
	}
	return true
}

// wholeNumber leaves out what stands behind the point. It can be Infinity.
func wholeNumber(typed string, usual int) float64 {
	n := text.JSNumber(typed)
	if n == 0 || math.IsNaN(n) {
		n = float64(usual)
	}
	return max(1, math.Trunc(n))
}

func (a *API) addV1() {
	kind := func(name, single string, usualSize int, fields []v1Field, filters map[string]reads, items func(*cards.Catalog) cards.List, find func(*cards.Catalog, cards.ID) (at int, ok bool)) {
		a.add("/v1/"+name, func(ctx context.Context, c Cards, q Question) (answers.Answer, error) {
			return listV1(ctx, name, items(c.English), fields, filters, q.Params, usualSize)
		})
		a.add("/v1/"+name+"/{id}", func(_ context.Context, c Cards, q Question) (answers.Answer, error) {
			at, ok := find(c.English, cards.ID(q.Path[2]))
			if !ok {
				return notInV1(), nil
			}
			return good(jsonvalue.Member{Key: single, Value: inV1(fields, items(c.English).At(at))}), nil
		})
	}
	kind("cards", "card", 100, v1Card, v1CardFilters, (*cards.Catalog).Cards, (*cards.Catalog).CardAt)
	kind("sets", "set", mostInV1, v1Set, v1SetFilters, (*cards.Catalog).Sets, (*cards.Catalog).SetAt)
	for _, name := range []string{"types", "subtypes", "supertypes"} {
		a.add("/v1/"+name, func(_ context.Context, c Cards, _ Question) (answers.Answer, error) {
			return good(jsonvalue.Member{Key: name, Value: c.EnglishLists.words[name]}), nil
		})
	}
	// Everything else of this length has the 404 of version 1, and longer addresses the usual one.
	for _, pattern := range []string{"/v1", "/v1/{resource}", "/v1/{resource}/{id}"} {
		a.add(pattern, func(context.Context, Cards, Question) (answers.Answer, error) { return notInV1(), nil })
	}
}

// notInV1 is the "not found" that version 1 always had.
func notInV1() answers.Answer {
	return inJSON(http.StatusNotFound, number("status", http.StatusNotFound), jsonvalue.Member{Key: "error", Value: jsonvalue.Text("Not Found")})
}
