package search

import (
	"errors"
	"fmt"
	"math"
	"strconv"
	"strings"
	"sync"

	"github.com/malachithorne/openptcg/internal/jsonvalue"
)

const maxPageSize = 250

// Page is a part of what was found. Only ReadPage makes one.
type Page struct{ number, size int }

// ReadPage reads page and pageSize. Without them it is the first page, and as large as it may be.
func ReadPage(page, pageSize string) (Page, error) {
	number, err := positive(page, 1)
	if err != nil {
		return Page{}, err
	}
	// JSON in JavaScript has no larger whole numbers, and would say null.
	if number > 1<<53-1 {
		return Page{}, fmt.Errorf("%w: there is no such page", ErrBadQuery)
	}
	size, err := positive(pageSize, maxPageSize)
	if err != nil {
		return Page{}, err
	}
	return Page{number, min(size, maxPageSize)}, nil
}

// Number counts from 1.
func (p Page) Number() int { return p.number }

// Size is how many items fit on it, and not how many there are.
func (p Page) Size() int { return p.size }

// Of gives the places on this page. Behind the last page there are none.
func (p Page) Of(found []int) []int {
	from := min((p.number-1)*p.size, len(found))
	return found[from:min(from+p.size, len(found))]
}

// positive reads a whole number of any length. Those too large for an int become the largest one.
func positive(typed string, missing int) (int, error) {
	if typed == "" {
		return missing, nil
	}
	if areDigits(typed) {
		n, err := strconv.Atoi(typed)
		if errors.Is(err, strconv.ErrRange) {
			return math.MaxInt, nil
		}
		if err == nil && n > 0 {
			return n, nil
		}
	}
	return 0, fmt.Errorf("%w: expected a positive whole number", ErrBadQuery)
}

// Chosen are the fields an app wants to have. The zero value wants everything.
type Chosen struct{ parts []part }

type part struct {
	name string
	// below is nil when everything at this name is wanted. It is made when a card first has something there: visitors can write a field a thousand levels deep that no card has.
	below func() Chosen
}

// ReadChosen reads select, such as "id,set.name".
func ReadChosen(typed string) Chosen { return chosen(listIn(typed)) }

func chosen(fields []string) Chosen {
	var c Chosen
	at, whole, inside := map[string]int{}, map[string]bool{}, map[string][]string{}
	for _, field := range fields {
		name, rest, deeper := strings.Cut(field, ".")
		if _, known := at[name]; !known {
			at[name] = len(c.parts)
			c.parts = append(c.parts, part{name: name})
		}
		if deeper {
			inside[name] = append(inside[name], rest)
		} else {
			whole[name] = true
		}
	}
	for i, p := range c.parts {
		if !whole[p.name] {
			c.parts[i].below = sync.OnceValue(func() Chosen { return chosen(inside[p.name]) })
		}
	}
	return c
}

// From keeps only the chosen fields of an item, in the order in which they were asked for.
func (c Chosen) From(item jsonvalue.Value) jsonvalue.Value {
	if len(c.parts) == 0 {
		return item
	}
	// A visitor can name thousands of fields that no card has.
	members := make([]jsonvalue.Member, 0, min(len(c.parts), item.Len()))
	for _, p := range c.parts {
		v := item.Get(p.name)
		if p.below != nil {
			v = p.inside(v)
		}
		if !v.Missing() {
			members = append(members, jsonvalue.Member{Key: p.name, Value: v})
		}
	}
	return jsonvalue.Object(members...)
}

// inside is missing for a value that has nothing inside. In a list, null takes its place.
func (p part) inside(v jsonvalue.Value) jsonvalue.Value {
	if isSingle(v) || v.IsNull() || v.Missing() {
		return jsonvalue.Value{}
	}
	// An empty list stays one, and an empty object too.
	if v.Len() == 0 {
		return v
	}
	var items []jsonvalue.Value
	for item := range v.Items() {
		items = append(items, p.inside(item))
	}
	if len(items) > 0 {
		return jsonvalue.List(items...)
	}
	return p.below().From(v)
}
