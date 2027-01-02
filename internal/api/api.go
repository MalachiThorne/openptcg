// Package api answers /v2, /ja/v2, /v1 and /health. It knows nothing about connections, limits or compression.
package api

import (
	"context"
	"errors"
	"log/slog"
	"net/http"
	"net/url"
	"slices"
	"strings"
	"time"
	"unicode/utf16"

	"github.com/go-chi/chi/v5"

	"github.com/malachithorne/openptcg/internal/answers"
	"github.com/malachithorne/openptcg/internal/cards"
	"github.com/malachithorne/openptcg/internal/jsonvalue"
	"github.com/malachithorne/openptcg/internal/search"
	"github.com/malachithorne/openptcg/internal/text"
)

// Cards is what one request sees from its first line to its last.
type Cards struct {
	English, Japanese           *cards.Catalog // Japanese is nil when it is switched off
	EnglishLists, JapaneseLists Lists
	// The days of the prices on the cards, such as "2026/12/31", for /health. It is asked all the time, and looking through all cards would take 5 ms. Empty: there are no prices.
	TCGplayerDay, CardmarketDay string
}

// Lists are made once from the cards of one language. They hold no prices, so new prices do not change them.
type Lists struct {
	Cards, Sets *search.Lists
	// The finished content of /v2/types and the like, by the last part of the address.
	words map[string]jsonvalue.Value
}

// NewLists takes a moment for each language, so it is for the start of the program.
func NewLists(c *cards.Catalog) Lists {
	lists := Lists{Cards: search.NewLists(c.Cards()), Sets: search.NewLists(c.Sets()), words: map[string]jsonvalue.Value{}}
	for name, field := range map[string]string{"types": "types", "subtypes": "subtypes", "supertypes": "supertype", "rarities": "rarity"} {
		lists.words[name] = wordsIn(c.Cards(), field)
	}
	return lists
}

// wordsIn lists what the cards have in a field, each once and in the order of JavaScript's sort().
func wordsIn(items cards.List, field string) jsonvalue.Value {
	seen := map[string]bool{}
	add := func(v jsonvalue.Value) {
		if word, ok := v.Text(); ok {
			seen[word] = true
		}
	}
	for _, card := range items.All() {
		value := card.Get(field)
		add(value)
		for item := range value.Items() {
			add(item)
		}
	}
	var words []string
	for word := range seen {
		words = append(words, word)
	}
	slices.SortFunc(words, func(a, b string) int { return slices.Compare(utf16.Encode([]rune(a)), utf16.Encode([]rune(b))) })
	var list []jsonvalue.Value
	for _, word := range words {
		list = append(list, jsonvalue.Text(word))
	}
	return jsonvalue.List(list...)
}

// Parts is what an API needs from outside.
type Parts struct {
	Version string           // what /health says
	Now     func() time.Time // decides which prices are old
	Log     *slog.Logger     // gets the mistakes that a visitor only sees as a 500
}

// API answers questions. It never changes, so any number of requests can use it at once.
type API struct {
	parts  Parts
	router *chi.Mux
	routes map[string]route // by the pattern that the router found
}

type route func(ctx context.Context, c Cards, q Question) (answers.Answer, error)

// errNotFound becomes the 404.
var errNotFound = errors.New("not found")

func New(parts Parts) *API {
	a := &API{parts: parts, router: chi.NewRouter(), routes: map[string]route{}}
	a.add("/health", a.health)
	a.addLanguage("/v2", func(c Cards) (*cards.Catalog, Lists) { return c.English, c.EnglishLists })
	// The same addresses with the language in front, such as /ja/v2/cards/SV3_ja-6.
	a.addLanguage("/ja/v2", func(c Cards) (*cards.Catalog, Lists) { return c.Japanese, c.JapaneseLists })
	a.addV1()
	return a
}

func (a *API) add(pattern string, r route) {
	// Only its search for the pattern is used. It would give a handler the connection, which nobody here should have.
	a.router.Get(pattern, func(http.ResponseWriter, *http.Request) { panic("api: the router only finds routes") })
	a.routes[pattern] = r
}

func (a *API) addLanguage(front string, of func(Cards) (*cards.Catalog, Lists)) {
	// last is the last part of the address: an ID, or the name of a list.
	add := func(pattern string, answer func(ctx context.Context, c *cards.Catalog, l Lists, last string, p Params) (answers.Answer, error)) {
		a.add(front+pattern, func(ctx context.Context, c Cards, q Question) (answers.Answer, error) {
			catalog, lists := of(c)
			if catalog == nil {
				return answers.Answer{}, errNotFound
			}
			return answer(ctx, catalog, lists, q.Path[len(q.Path)-1], q.Params)
		})
	}
	add("/cards", func(ctx context.Context, c *cards.Catalog, l Lists, _ string, p Params) (answers.Answer, error) {
		return list(ctx, c.Cards(), l.Cards, p)
	})
	add("/sets", func(ctx context.Context, c *cards.Catalog, l Lists, _ string, p Params) (answers.Answer, error) {
		return list(ctx, c.Sets(), l.Sets, p)
	})
	add("/cards/{id}", func(_ context.Context, c *cards.Catalog, _ Lists, id string, p Params) (answers.Answer, error) {
		at, ok := c.CardAt(cards.ID(id))
		return one(c.Cards(), at, ok, p)
	})
	add("/sets/{id}", func(_ context.Context, c *cards.Catalog, _ Lists, id string, p Params) (answers.Answer, error) {
		at, ok := c.SetAt(cards.ID(id))
		return one(c.Sets(), at, ok, p)
	})
	for _, name := range []string{"types", "subtypes", "supertypes", "rarities"} {
		add("/"+name, func(_ context.Context, _ *cards.Catalog, l Lists, name string, _ Params) (answers.Answer, error) {
			return good(jsonvalue.Member{Key: "data", Value: l.words[name]}), nil
		})
	}
}

// refused are the methods that an API which can only be read answers with a 405. Everything that is in no list is no request at all: 400.
// These are the methods that Node knows, without TRACE, which it does not let through.
var refused = []string{"ACL", "BIND", "CHECKOUT", "CONNECT", "COPY", "DELETE", "LINK", "LOCK", "M-SEARCH", "MERGE", "MKACTIVITY", "MKCALENDAR", "MKCOL", "MOVE", "NOTIFY", "PATCH", "POST", "PROPFIND", "PROPPATCH",
	"PURGE", "PUT", "QUERY", "REBIND", "REPORT", "SEARCH", "SOURCE", "SUBSCRIBE", "UNBIND", "UNLINK", "UNLOCK", "UNSUBSCRIBE"}

// Answer never fails: a mistake becomes an answer, too. ctx limits how long a search may take.
func (a *API) Answer(ctx context.Context, c Cards, q Question) answers.Answer {
	switch {
	case q.Method == http.MethodOptions:
		return permission(q.Header)
	case slices.Contains(refused, q.Method):
		return Failure(http.StatusMethodNotAllowed)
	case q.Method != http.MethodGet && q.Method != http.MethodHead:
		return Failure(http.StatusBadRequest)
	}
	// Escaped, so that a "/" inside an ID does not look like a longer address. The routes take the parts from the question.
	var path strings.Builder
	for _, part := range q.Path {
		path.WriteString("/" + url.PathEscape(part))
	}
	r, ok := a.routes[a.router.Find(chi.NewRouteContext(), http.MethodGet, path.String())]
	if !ok {
		return Failure(http.StatusNotFound)
	}
	answer, err := r(ctx, c, q)
	switch {
	case err == nil:
		return answer
	case errors.Is(err, errNotFound):
		return Failure(http.StatusNotFound)
	case errors.Is(err, search.ErrBadQuery):
		return Failure(http.StatusBadRequest)
	}
	a.parts.Log.Error("an answer could not be made", "error", err)
	return Failure(http.StatusInternalServerError)
}

// permission is for browsers, which ask before they let a page send a header such as X-Api-Key.
func permission(asked http.Header) answers.Answer {
	allowed := strings.Join(asked.Values("Access-Control-Request-Headers"), ", ")
	if len(asked.Values("Access-Control-Request-Headers")) == 0 {
		allowed = "X-Api-Key, Content-Type"
	}
	return answers.Answer{Status: http.StatusNoContent, Header: http.Header{
		"Access-Control-Allow-Origin":  {"*"},
		"Access-Control-Allow-Methods": {"GET, HEAD, OPTIONS"},
		"Access-Control-Allow-Headers": {allowed},
		"Access-Control-Max-Age":       {"86400"},
	}}
}

// list answers a search in all cards or sets of a language.
func list(ctx context.Context, items cards.List, lists *search.Lists, p Params) (answers.Answer, error) {
	page, err := search.ReadPage(p.first("page"), p.first("pageSize"))
	if err != nil {
		return answers.Answer{}, err
	}
	var found []int
	// Not strings.TrimSpace, which knows other spaces than JavaScript.
	if q := text.TrimSpace(p.first("q")); q == "" || q == "*" || q == "*:*" {
		found = make([]int, items.Len())
		for i := range found {
			found[i] = i
		}
	} else {
		query, err := search.Parse(q)
		if err != nil {
			return answers.Answer{}, err
		}
		if found, err = search.Find(ctx, items, lists, query); err != nil {
			return answers.Answer{}, err
		}
	}
	if found, err = search.Sort(ctx, items, found, p.first("orderBy")); err != nil {
		return answers.Answer{}, err
	}
	fields := search.ReadChosen(p.first("select"))
	var data []jsonvalue.Value
	for _, at := range page.Of(found) {
		data = append(data, fields.From(items.At(at)))
	}
	return good(jsonvalue.Member{Key: "data", Value: jsonvalue.List(data...)}, number("page", page.Number()), number("pageSize", page.Size()), number("count", len(data)), number("totalCount", len(found))), nil
}

func number(key string, n int) jsonvalue.Member {
	return jsonvalue.Member{Key: key, Value: jsonvalue.Number(float64(n))}
}

// one answers a single card or set.
func one(items cards.List, at int, ok bool, p Params) (answers.Answer, error) {
	if !ok {
		return answers.Answer{}, errNotFound
	}
	return good(jsonvalue.Member{Key: "data", Value: search.ReadChosen(p.first("select")).From(items.At(at))}), nil
}

func (a *API) health(_ context.Context, c Cards, _ Question) (answers.Answer, error) {
	japanese := jsonvalue.Null()
	if c.Japanese != nil {
		japanese = jsonvalue.Object(number("sets", c.Japanese.Sets().Len()), number("cards", c.Japanese.Cards().Len()))
	}
	answer := good(
		jsonvalue.Member{Key: "ok", Value: jsonvalue.Bool(true)},
		jsonvalue.Member{Key: "version", Value: jsonvalue.Text(a.parts.Version)},
		number("sets", c.English.Sets().Len()), number("cards", c.English.Cards().Len()),
		jsonvalue.Member{Key: "japanese", Value: japanese},
		// Past prices come with issue 120.
		jsonvalue.Member{Key: "history", Value: jsonvalue.Bool(false)},
		jsonvalue.Member{Key: "prices", Value: jsonvalue.Object(a.age("tcgplayer", c.TCGplayerDay), a.age("cardmarket", c.CardmarketDay))},
	)
	answer.Header.Set("Cache-Control", "no-store")
	return answer, nil
}

// staleAfter is in src/prices.ts, too.
const staleAfter = 3 * 24 * time.Hour

// age says from which day the prices of a shop are, and whether that is too long ago. Without a day there are no prices.
func (a *API) age(shop, day string) jsonvalue.Member {
	updated, stale := jsonvalue.Null(), true
	if day != "" {
		updated = jsonvalue.Text(day)
		date, err := time.Parse("2006/01/02", day)
		stale = err != nil || a.parts.Now().Sub(date) > staleAfter
	}
	return jsonvalue.Member{Key: shop, Value: jsonvalue.Object(jsonvalue.Member{Key: "updatedAt", Value: updated}, jsonvalue.Member{Key: "stale", Value: jsonvalue.Bool(stale)})}
}

func good(members ...jsonvalue.Member) answers.Answer { return inJSON(http.StatusOK, members...) }

var messages = map[int]string{
	http.StatusBadRequest:                  "Bad Request. Your request is either malformed, or is missing one or more required fields.",
	http.StatusNotFound:                    "The requested resource was not found.",
	http.StatusMethodNotAllowed:            "Method not allowed.",
	http.StatusRequestTimeout:              "The request took too long to arrive.",
	http.StatusTooManyRequests:             "Too many requests. Please slow down.",
	http.StatusRequestHeaderFieldsTooLarge: "The request is too long. Split a long search into several shorter ones.",
	http.StatusInternalServerError:         "Something went wrong on our end.",
}

// Failure writes every error answer, apart from the 404 of version 1. What went wrong inside is never in it.
func Failure(status int) answers.Answer {
	message, ok := messages[status]
	if !ok {
		panic("api: no message for status " + http.StatusText(status))
	}
	return inJSON(status, jsonvalue.Member{Key: "error", Value: jsonvalue.Object(jsonvalue.Member{Key: "message", Value: jsonvalue.Text(message)}, number("code", status))})
}

func inJSON(status int, members ...jsonvalue.Member) answers.Answer {
	keep := "no-store"
	if status == http.StatusOK {
		keep = "public, max-age=300"
	}
	return answers.Answer{Status: status, Body: jsonvalue.Object(members...).Append(nil), Header: http.Header{
		"Content-Type":                {"application/json; charset=utf-8"},
		"X-Content-Type-Options":      {"nosniff"},
		"Cache-Control":               {keep},
		"Access-Control-Allow-Origin": {"*"},
	}}
}
