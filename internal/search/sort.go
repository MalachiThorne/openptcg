package search

import (
	"cmp"
	"context"
	"fmt"
	"slices"
	"strings"

	"github.com/malachithorne/openptcg/internal/cards"
	"github.com/malachithorne/openptcg/internal/jsonvalue"
	"github.com/malachithorne/openptcg/internal/text"
)

const maxSortFields = 10

// Sort gives the same places in the order of orderBy, such as "set.releaseDate,-hp". found stays as it is. What is equal keeps its order, in both directions.
// Of several values the first one counts, and an item without any comes last, also in both directions.
// When ctx ends first, the error wraps ErrBadQuery, as in Find. It is looked at before each field.
func Sort(ctx context.Context, items cards.List, found []int, orderBy string) ([]int, error) {
	fields := listIn(orderBy)
	if len(fields) > maxSortFields {
		return nil, fmt.Errorf("%w: sort by at most %d fields", ErrBadQuery, maxSortFields)
	}
	sorted, known := slices.Clone(found), map[string]bool{}
	// open are the parts of sorted whose items are equal in all fields so far. Only they are looked at for the next field.
	open := [][]int{sorted}
	for _, typed := range fields {
		if ctx.Err() != nil {
			return nil, errTooSlow
		}
		path, down := strings.CutPrefix(typed, "-")
		if !down {
			path = strings.TrimPrefix(typed, "+")
		}
		// What is equal in a field is still equal when it is asked for again, also the other way round.
		if !known[path] {
			known[path] = true
			open = sortParts(items, open, strings.Split(path, "."), down)
		}
	}
	return sorted, nil
}

// sortParts sorts each part for itself by one field, and gives those smaller parts that are still equal.
func sortParts(items cards.List, parts [][]int, path []string, down bool) (equal [][]int) {
	places := slices.Concat(parts...)
	keys := sortKeysOf(items, places, path)
	keys.down = down
	order := make([]int, len(places))
	for i := range order {
		order[i] = i
	}
	for _, part := range parts {
		mine := order[:len(part)]
		order = order[len(part):]
		slices.SortStableFunc(mine, keys.compare)
		begin := 0
		for i, at := range mine {
			part[i] = places[at]
			if i > 0 && keys.compare(mine[i-1], at) != 0 {
				equal = appendSeveral(equal, part[begin:i])
				begin = i
			}
		}
		equal = appendSeveral(equal, part[begin:])
	}
	return equal
}

// appendSeveral leaves out a part with a single item, which needs no more sorting.
func appendSeveral(parts [][]int, part []int) [][]int {
	if len(part) < 2 {
		return parts
	}
	return append(parts, part)
}

// listIn reads a list such as "name, -hp". Nothing between two commas does not count.
func listIn(typed string) (fields []string) {
	for field := range strings.SplitSeq(typed, ",") {
		if field = text.TrimSpace(field); field != "" {
			fields = append(fields, field)
		}
	}
	return fields
}

// sortKeys says for one field what each found item is sorted by.
type sortKeys struct {
	down bool
	// values has each different text once: 21,000 cards have 4,000 names.
	values []sortKey
	// at has the place in values for each item, or nowhere.
	at []int32
}

type sortKey struct {
	isNumber bool
	number   float64
	// text is empty for a number, unless the same field also has texts.
	text text.Key
}

const nowhere = -1

func (k sortKeys) compare(a, b int) int {
	x, y := k.at[a], k.at[b]
	switch {
	case x == y:
		return 0
	case x == nowhere:
		return 1
	case y == nowhere:
		return -1
	}
	c := k.values[x].compare(k.values[y])
	if k.down {
		return -c
	}
	return c
}

func (k sortKey) compare(other sortKey) int {
	if k.isNumber && other.isNumber {
		return cmp.Compare(k.number, other.number)
	}
	return cmp.Compare(k.text, other.text)
}

func sortKeysOf(items cards.List, found []int, path []string) sortKeys {
	k := sortKeys{at: make([]int32, len(found))}
	known, folded, numbers := map[string]int32{}, []text.Folded{}, 0
	for i, place := range found {
		k.at[i] = nowhere
		walk(items.At(place), path, func(json jsonvalue.Value) bool {
			n, isNumber := json.Number()
			if path[0] == "number" {
				n, isNumber = digits((&value{json: json}).raw()), true
			}
			if isNumber {
				k.at[i] = int32(len(k.values))
				k.values = append(k.values, sortKey{isNumber: true, number: n})
				folded = append(folded, text.Folded{})
				numbers++
				return false
			}
			raw := (&value{json: json}).raw()
			at, ok := known[raw]
			if !ok {
				at = int32(len(k.values))
				known[raw] = at
				k.values = append(k.values, sortKey{})
				folded = append(folded, text.Fold(raw))
			}
			k.at[i] = at
			return false
		})
	}
	if numbers == len(k.values) {
		return k
	}
	// A number next to a text is compared as text.
	for i, v := range k.values {
		if v.isNumber {
			folded[i] = text.Fold(string(jsonvalue.Number(v.number).Append(nil)))
		}
	}
	for i, key := range text.Keys(folded) {
		k.values[i].text = key
	}
	return k
}

// digits is 4 for "TG04", "4" and "H4", so these stand together as in the original API. A number without digits comes last.
func digits(number string) float64 {
	from := strings.IndexAny(number, "0123456789")
	if from < 0 {
		return 1<<53 - 1
	}
	number = number[from:]
	return text.JSNumber(number[:len(number)-len(strings.TrimLeft(number, "0123456789"))])
}
