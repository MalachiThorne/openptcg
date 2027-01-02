// Package search reads the search language, finds, sorts and cuts.
package search

import (
	"context"
	"errors"

	"experiments/shapes/internal/cards"
	"experiments/shapes/internal/jsonvalue"
)

// ErrBadQuery is wrapped by every error that is the visitor's mistake. It becomes a 400.
var ErrBadQuery = errors.New("bad search")

// Query is a search that was read and can be run. Only Parse makes one.
type Query struct{ node node }

// node is one of and, or, not, field. The method keeps others out.
type node interface{ isNode() }

func Parse(typed string) (Query, error) { panic("sketch") }

// Lists are the word lists of one list of cards or sets. They hold positions, and no prices, so they stay good when prices change.
type Lists struct{}

func NewLists(items cards.List) *Lists { panic("sketch") }

// Find gives positions in items, in their order. Without lists it reads every item. It stops with ErrBadQuery when ctx ends.
func Find(ctx context.Context, items cards.List, lists *Lists, q Query) ([]int, error) {
	panic("sketch")
}

// Sort gives the same places in another order, and leaves found as it is.
func Sort(ctx context.Context, items cards.List, found []int, orderBy string) ([]int, error) {
	panic("sketch")
}

// Page is a part of what was found. Only ReadPage makes one.
type Page struct{ number, size int }

func ReadPage(page, pageSize string) (Page, error) { panic("sketch") }
func (p Page) Number() int                         { panic("sketch") }
func (p Page) Size() int                           { panic("sketch") }
func (p Page) Of(found []int) []int                { panic("sketch") }

// Chosen are the fields an app wants to have. The zero value wants everything.
type Chosen struct{}

func ReadChosen(typed string) Chosen                       { panic("sketch") }
func (c Chosen) From(item jsonvalue.Value) jsonvalue.Value { panic("sketch") }
