// Package api answers /v2, /ja/v2, /v1, /prices and /health. It knows nothing about connections, limits or compression.
package api

import (
	"context"
	"net/http"
	"time"

	"experiments/shapes/internal/answers"
	"experiments/shapes/internal/cards"
	"experiments/shapes/internal/history"
	"experiments/shapes/internal/search"
)

// Cards is what one request sees from its first line to its last.
type Cards struct {
	English, Japanese           *cards.Catalog // Japanese is nil when it is switched off
	EnglishLists, JapaneseLists Lists
}

// Lists are the word lists of one language.
type Lists struct{ Cards, Sets *search.Lists }

// Past is nil when there is no history.
type Past interface {
	Read(shop history.Shop, product int, from, to history.Day) (map[string][]history.Point, error)
}

// Question is a request after our own reader of addresses. The header is only read by OPTIONS.
type Question struct {
	Method string
	Path   []string
	Params Params
	Header http.Header
}

// Params keeps repeated parameters in their order: /v2 takes the first, /v1 all.
type Params []struct{ Name, Value string }

// ReadTarget reads an address as a browser does.
func ReadTarget(method, target string, header http.Header) (Question, error) { panic("sketch") }

type API struct{}

func New(past Past, now func() time.Time) *API { panic("sketch") }

// Answer never fails: a mistake becomes an answer, too.
func (a *API) Answer(ctx context.Context, c Cards, q Question) answers.Answer { panic("sketch") }

// Failure is the only place that writes an error answer.
func Failure(status int) answers.Answer { panic("sketch") }
