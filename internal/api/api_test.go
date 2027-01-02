package api

import (
	"bytes"
	"context"
	"encoding/json"
	"log/slog"
	"maps"
	"net/http"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/malachithorne/openptcg"
	"github.com/malachithorne/openptcg/internal/answers"
	"github.com/malachithorne/openptcg/internal/cards"
	"github.com/malachithorne/openptcg/internal/config"
)

// The real cards, loaded once for all tests.
var realCards = sync.OnceValues(func() (Cards, error) {
	english, err := cards.LoadEnglish(openptcg.Files(), "../../data", config.OriginalImages)
	if err != nil {
		return Cards{}, err
	}
	japanese, err := cards.LoadJapanese(openptcg.Files())
	if err != nil {
		return Cards{}, err
	}
	return Cards{English: english, Japanese: japanese, EnglishLists: NewLists(english), JapaneseLists: NewLists(japanese)}, nil
})

func cardsOf(t testing.TB) Cards {
	t.Helper()
	c, err := realCards()
	if err != nil {
		t.Fatal(err)
	}
	return c
}

func newAPI(log *bytes.Buffer) *API {
	return New(Parts{Version: "dev", Now: func() time.Time { return time.Date(2027, 1, 2, 12, 0, 0, 0, time.UTC) }, Log: slog.New(slog.NewTextHandler(log, nil))})
}

func ask(t testing.TB, a *API, c Cards, method, target string, header http.Header) answers.Answer {
	t.Helper()
	q, err := ReadTarget(method, target, header)
	if err != nil {
		return Failure(http.StatusBadRequest)
	}
	return a.Answer(t.Context(), c, q)
}

// One question or more for each address, compared with what today's code answers.
func TestAnswersAsNode(t *testing.T) {
	t.Parallel()
	statuses := sameAsNode(t, "answers.ts")
	for _, status := range []int{200, 204, 400, 404, 405} {
		if statuses[status] < 5 {
			t.Errorf("only %d answers with status %d", statuses[status], status)
		}
	}
}

// sameAsNode asks what a program in scripts/golden asks today's code, and counts the statuses.
func sameAsNode(t *testing.T, program string, args ...string) map[int]int {
	t.Helper()
	lines, err := askNode(program, args...)
	if err != nil {
		t.Fatal(err)
	}
	c, log := cardsOf(t), &bytes.Buffer{}
	a, statuses := newAPI(log), map[int]int{}
	for _, line := range lines {
		var method, target, body string
		var asked, header map[string]string
		var status int
		if err := json.Unmarshal(line, &[]any{&method, &target, &asked, &status, &header, &body}); err != nil {
			t.Fatal(err)
		}
		sent := http.Header{}
		for name, value := range asked {
			sent.Set(name, value)
		}
		got := ask(t, a, c, method, target, sent)
		gotHeader := map[string]string{}
		for name, values := range got.Header {
			gotHeader[strings.ToLower(name)] = strings.Join(values, ", ")
		}
		if got.Status != status || !maps.Equal(gotHeader, header) || string(got.Body) != body {
			t.Errorf("%s %s\n  Node %d %v %.300s\n  Go   %d %v %.300s", method, target, status, header, body, got.Status, gotHeader, got.Body)
		}
		statuses[status]++
	}
	if log.Len() > 0 {
		t.Errorf("no visitor's mistake belongs into the log: %s", log)
	}
	return statuses
}

func TestMethodsThatNodeRefusesByItself(t *testing.T) {
	t.Parallel()
	a := newAPI(&bytes.Buffer{})
	for method, status := range map[string]int{"TRACE": 400, "FOO": 400, "get": 400, "": 400, "CONNECT": 405, "M-SEARCH": 405} {
		if got := a.Answer(t.Context(), Cards{}, Question{Method: method}).Status; got != status {
			t.Errorf("%q: %d, not %d", method, got, status)
		}
	}
}

func TestWithoutJapanese(t *testing.T) {
	t.Parallel()
	c, a := cardsOf(t), newAPI(&bytes.Buffer{})
	c.Japanese, c.JapaneseLists = nil, Lists{}
	for _, target := range []string{"/ja/v2/cards", "/ja/v2/types", "/ja/v2/sets/SV3_ja"} {
		if got := ask(t, a, c, "GET", target, nil).Status; got != 404 {
			t.Errorf("%s: %d", target, got)
		}
	}
	if got := string(ask(t, a, c, "GET", "/health", nil).Body); !strings.Contains(got, `"japanese":null`) {
		t.Error(got)
	}
}

func TestHealthSaysHowOldThePricesAre(t *testing.T) {
	t.Parallel()
	for day, stale := range map[string]string{"2026/12/31": "false", "2026/12/30": "true", "2020/01/01": "true"} {
		c := cardsOf(t)
		c.CardmarketDay = day
		want := `"prices":{"tcgplayer":{"updatedAt":null,"stale":true},"cardmarket":{"updatedAt":"` + day + `","stale":` + stale + `}}}`
		if got := string(ask(t, newAPI(&bytes.Buffer{}), c, "GET", "/health", nil).Body); !strings.HasSuffix(got, want) {
			t.Errorf("%s\n  does not end with %s", got, want)
		}
	}
}

// The time for a search counts for the sorting, too.
func TestASearchThatTakesTooLongIsA400(t *testing.T) {
	t.Parallel()
	c, a := cardsOf(t), newAPI(&bytes.Buffer{})
	late, cancel := context.WithCancel(t.Context())
	cancel()
	for target, status := range map[string]int{"/v2/cards?q=name:*a*": 400, "/v2/cards?orderBy=name": 400, "/v2/cards": 200, "/v2/cards/base1-4": 200} {
		q, err := ReadTarget("GET", target, nil)
		if err != nil {
			t.Fatal(err)
		}
		if got := a.Answer(late, c, q); got.Status != status {
			t.Errorf("%s: %d, not %d", target, got.Status, status)
		}
	}
}

func TestOurMistakesAreLoggedAndNotShown(t *testing.T) {
	t.Parallel()
	var log bytes.Buffer
	a := newAPI(&log)
	a.routes["/health"] = func(context.Context, Cards, Question) (answers.Answer, error) {
		return answers.Answer{}, context.Canceled
	}
	got := ask(t, a, Cards{}, "GET", "/health", nil)
	if got.Status != 500 || string(got.Body) != `{"error":{"message":"Something went wrong on our end.","code":500}}` || got.Header.Get("Cache-Control") != "no-store" {
		t.Errorf("%d %s", got.Status, got.Body)
	}
	if !strings.Contains(log.String(), context.Canceled.Error()) {
		t.Errorf("the log does not say what happened: %s", log.String())
	}
}

func BenchmarkAnswer(b *testing.B) {
	c, a := cardsOf(b), newAPI(&bytes.Buffer{})
	for name, target := range map[string]string{
		"one card": "/v2/cards/base1-4", "250 cards": "/v2/cards?pageSize=250", "health": "/health", "types": "/v2/types", "search": "/v2/cards?q=name:charizard&pageSize=20",
		"ten sorts of all": "/v2/cards?pageSize=1&orderBy=supertype,types,subtypes,rarity,artist,hp,name,flavorText,rules,attacks.text", "sort of all": "/v2/cards?pageSize=1&orderBy=attacks.text", "10 KB ID": "/v2/cards/" + strings.Repeat("%2F", 3400),
	} {
		b.Run(name, func(b *testing.B) {
			b.ReportAllocs()
			for b.Loop() {
				ask(b, a, c, "GET", target, nil)
			}
		})
	}
}
