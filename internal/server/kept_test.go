package server

import (
	"context"
	"fmt"
	"io"
	"log/slog"
	"net"
	"net/http"
	"runtime"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"testing/synctest"
	"time"

	"github.com/malachithorne/openptcg"
	"github.com/malachithorne/openptcg/internal/answers"
	"github.com/malachithorne/openptcg/internal/api"
	"github.com/malachithorne/openptcg/internal/cards"
	"github.com/malachithorne/openptcg/internal/config"
)

// ask goes through everything but the network.
func ask(ctx context.Context, s *Server, target string, header http.Header) answers.Answer {
	r := (&http.Request{Method: "GET", RequestURI: target, Header: header}).WithContext(ctx)
	return s.finished(r)
}

// withDay makes cards that can be told apart, as if new prices had come.
func withDay(day string) api.Cards { return api.Cards{TCGplayerDay: day} }

// 100 visitors ask for one address. The first one leaves, and new prices arrive while the answer is being made. GitHub runs this with -race.
func TestManyAskForOneAddress(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		goOn := make(chan struct{})
		var made atomic.Int32
		live := NewLive(withDay("old"), 1<<20)
		s := New(Parts{Live: live, MaxSearch: time.Hour, Log: slog.New(slog.DiscardHandler), API: answerer(func(ctx context.Context, c api.Cards, _ api.Question) answers.Answer {
			made.Add(1)
			<-goOn
			if ctx.Err() != nil {
				return content(500, "no-store", "ended by a visitor who left")
			}
			return content(200, "public, max-age=300", c.TCGplayerDay)
		})})
		var visitors sync.WaitGroup
		visit := func(ctx context.Context, want string) {
			visitors.Go(func() {
				if a := ask(ctx, s, "/v2/cards/a-1", nil); string(a.Body) != want || a.Status != 200 || a.Header.Get("ETag") != etagOf([]byte(want)) {
					t.Errorf("%d %s, not %s", a.Status, a.Body, want)
				}
			})
		}
		first, leave := context.WithCancel(t.Context())
		visit(first, "old")
		synctest.Wait()
		for range 49 {
			visit(t.Context(), "old")
		}
		synctest.Wait()
		leave()
		live.Publish(withDay("new"))
		for range 50 {
			visit(t.Context(), "new")
		}
		synctest.Wait()
		close(goOn)
		visitors.Wait()
		visit(t.Context(), "new")
		visitors.Wait()
		if made.Load() != 2 {
			t.Errorf("made %d times, not once with the old prices and once with the new", made.Load())
		}
	})
}

// The same over real connections, where net/http notices that the first visitor has gone.
func TestManyConnectionsAskForOneAddress(t *testing.T) {
	t.Parallel()
	begun, left, goOn := make(chan struct{}), make(chan struct{}), make(chan struct{})
	var made atomic.Int32
	body := strings.Repeat("Pokémon ", 1000)
	address, _, _ := start(t, answerer(func(context.Context, api.Cards, api.Question) answers.Answer {
		if made.Add(1) == 1 {
			close(begun)
		}
		<-goOn
		return content(200, "public, max-age=300", body)
	}))
	go func() {
		defer close(left)
		c, err := net.Dial("tcp", address)
		if err != nil {
			t.Error(err)
			return
		}
		if _, err := io.WriteString(c, "GET /v2/sets HTTP/1.1\r\nHost: x\r\n\r\n"); err != nil {
			t.Error(err)
		}
		<-begun
		if err := c.Close(); err != nil {
			t.Error(err)
		}
	}()
	<-left
	var visitors sync.WaitGroup
	for range 99 {
		visitors.Go(func() {
			w, err := http.Get("http://" + address + "/v2/sets")
			if err != nil {
				t.Error(err)
				return
			}
			defer w.Body.Close()
			if got, err := io.ReadAll(w.Body); err != nil || w.StatusCode != 200 || string(got) != body {
				t.Errorf("%d, %d bytes, %v", w.StatusCode, len(got), err)
			}
		})
	}
	close(goOn)
	visitors.Wait()
	// Once as the first visitor asked for it, and once compressed.
	if made.Load() != 2 {
		t.Errorf("made %d times", made.Load())
	}
}

// What goes wrong goes wrong for all who wait for it, at once, and for nobody after them.
func TestWhatGoesWrongIsNotKept(t *testing.T) {
	t.Parallel()
	for name, c := range map[string]struct {
		fail   func(ctx context.Context) answers.Answer
		status int
	}{
		"a panic":                       {func(context.Context) answers.Answer { time.Sleep(time.Second / 2); panic("broken") }, 500},
		"a search that takes too long":  {func(ctx context.Context) answers.Answer { <-ctx.Done(); return api.Failure(400) }, 400},
		"something that does not exist": {func(context.Context) answers.Answer { time.Sleep(time.Second / 2); return api.Failure(404) }, 404},
	} {
		t.Run(name, func(t *testing.T) {
			synctest.Test(t, func(t *testing.T) {
				log := &safe{}
				var made atomic.Int32
				s := New(Parts{Live: NewLive(api.Cards{}, 1<<20), MaxSearch: time.Second, Log: slog.New(slog.NewTextHandler(log, nil)), API: answerer(func(ctx context.Context, _ api.Cards, _ api.Question) answers.Answer {
					if made.Add(1) == 1 {
						return c.fail(ctx)
					}
					return content(200, "public, max-age=300", "{}")
				})})
				var visitors sync.WaitGroup
				began := time.Now()
				for range 10 {
					visitors.Go(func() {
						if a := ask(t.Context(), s, "/v2/cards", nil); a.Status != c.status || a.Header.Get("Cache-Control") != "no-store" || a.Header.Get("Vary") != "Accept-Encoding" {
							t.Errorf("%d %v, not %d", a.Status, a.Header, c.status)
						}
					})
				}
				visitors.Wait()
				if made.Load() != 1 || time.Since(began) > time.Second {
					t.Errorf("made %d times, and it took %v", made.Load(), time.Since(began))
				}
				for range 2 {
					if a := ask(t.Context(), s, "/v2/cards", nil); a.Status != 200 {
						t.Errorf("the next one gets %d", a.Status)
					}
				}
				if made.Load() != 2 {
					t.Errorf("made %d times, not once more", made.Load())
				}
				if want := map[int]int{500: 1}[c.status]; strings.Count(log.String(), "broken") != want {
					t.Errorf("one mistake is one line in the log: %s", log)
				}
			})
		})
	}
}

// A kept answer belongs to those who read. Everybody else needs their own.
func TestKeptAnswersAreForReaders(t *testing.T) {
	t.Parallel()
	address, _, _ := start(t, answerer(func(_ context.Context, _ api.Cards, q api.Question) answers.Answer {
		return content(map[string]int{"GET": 200, "HEAD": 200, "POST": 405, "OPTIONS": 204}[q.Method], "public, max-age=300", "")
	}))
	for _, c := range []struct {
		method string
		status int
	}{{"GET", 200}, {"HEAD", 200}, {"POST", 405}, {"OPTIONS", 204}, {"GET", 200}} {
		if got, _ := get(t, c.method, "http://"+address+"/v2/cards", nil); got.StatusCode != c.status {
			t.Errorf("%s: %d, not %d", c.method, got.StatusCode, c.status)
		}
	}
}

func TestWhichAnswersAreKept(t *testing.T) {
	t.Parallel()
	made := 0
	s := New(Parts{Live: NewLive(api.Cards{}, 1<<20), MaxSearch: config.NoLimit, Log: slog.New(slog.DiscardHandler), API: answerer(func(_ context.Context, _ api.Cards, q api.Question) answers.Answer {
		made++
		if q.Path[0] == "health" {
			return content(200, "no-store", "{}")
		}
		return content(200, "public, max-age=300", "{}")
	})})
	for target, kept := range map[string]bool{
		"/v2/cards/a-1": true, "/v2/cards?q=prices": true, "/ja/v2/sets": true, "/v1/types": true, "/v2/%63ards": true,
		// Past prices change at midnight. All of these are one address.
		"/v2/cards/a-1/prices": false, "/v2/cards/a-1/prices?days=3": false, "/v2/cards/a-1/prices/": false, "/v2/cards/a-1/%70rices": false, "/v2/cards/a-1/x/../price%73//": false,
		"/health": false, "/prices/tcgplayer/a-1": false, "http://x/v2/cards": false,
	} {
		made = 0
		for range 2 {
			ask(t.Context(), s, target, nil)
		}
		if kept != (made == 1) {
			t.Errorf("%s: made %d times", target, made)
		}
	}
}

// Whoever has the answer is told so from a kept one, too, and that changes nothing for the next.
func TestKeptAnswersAreTheSame(t *testing.T) {
	t.Parallel()
	long := strings.Repeat("Pokémon ", 1000)
	address, _, _ := start(t, answerer(func(context.Context, api.Cards, api.Question) answers.Answer {
		return content(200, "public, max-age=300", long)
	}))
	url, first := "http://"+address+"/v2/cards", map[string]string{}
	for round := range 3 {
		for _, method := range []string{"GET", "HEAD"} {
			for _, encoding := range []string{"gzip", "identity", "gzip;q=0"} {
				for _, tag := range []string{"none", etagOf([]byte(long))} {
					got, body := get(t, method, url, http.Header{"Accept-Encoding": {encoding}, "If-None-Match": {tag}})
					got.Header.Del("Date")
					name, all := fmt.Sprint(method, encoding, tag), fmt.Sprint(got.StatusCode, got.Header, body)
					if round == 0 {
						first[name] = all
					} else if all != first[name] {
						t.Errorf("%s: %.300s, not %.300s", name, all, first[name])
					}
				}
			}
		}
	}
}

// inUse is what the program holds, without what is only waiting to be tidied up.
func inUse() int64 {
	// Twice, because a pool keeps what it has for one more round.
	runtime.GC()
	runtime.GC()
	var m runtime.MemStats
	runtime.ReadMemStats(&m)
	return int64(m.HeapAlloc)
}

// What kept answers take, as Go counts it, for every kind of answer that is kept, as the API really gives it. Not parallel, so no other test is measured with it.
func TestMemoryOfKeptAnswers(t *testing.T) {
	english, err := cards.LoadEnglish(openptcg.Files(), "../../data", config.OriginalImages)
	if err != nil {
		t.Fatal(err)
	}
	japanese, err := cards.LoadJapanese(openptcg.Files())
	if err != nil {
		t.Fatal(err)
	}
	all := api.Cards{English: english, EnglishLists: api.NewLists(english), Japanese: japanese, JapaneseLists: api.NewLists(japanese)}
	real := api.New(api.Parts{Version: "test", Now: time.Now, Log: slog.New(slog.DiscardHandler)})
	type kind struct {
		target string // The %d makes it another address with the same answer.
		more   int    // headers that a later step could add
	}
	var kinds []kind
	for _, target := range []string{
		"/v2/cards?n=%d", "/v2/cards?pageSize=3&n=%d", "/v2/cards?q=name:nobody&n=%d", "/v2/cards/base1-4?n=%d", "/v2/cards/base1-4?select=id&n=%d", "/v2/sets?n=%d", "/v2/sets/base1?n=%d", "/v2/types?n=%d",
		// Just above a size that Go hands out, so a seventh is lost.
		"/v2/types?" + strings.Repeat("a", 14_400) + "%d", "/ja/v2/cards?pageSize=3&n=%d", "/ja/v2/sets/SV3_ja?n=%d",
		"/v1/cards?page=1.%d", "/v1/cards?pageSize=3&page=1.%d", "/v1/cards/base1-4?n=%d", "/v1/sets?page=1.%d", "/v1/sets?name=nobody&page=1.%d", "/v1/sets/base1?n=%d", "/v1/types?n=%d",
	} {
		kinds = append(kinds, kind{target, 0})
	}
	for more := 1; more <= 32; more += 3 {
		kinds = append(kinds, kind{"/v2/types?n=%d", more})
	}
	for _, k := range kinds {
		for _, encoding := range []string{"identity", "gzip"} {
			var once sync.Once
			var answer answers.Answer
			maker := answerer(func(ctx context.Context, c api.Cards, q api.Question) answers.Answer {
				// The same answer for each, so that the test does not search ten thousand times.
				once.Do(func() {
					answer = real.Answer(ctx, c, q)
					for i := range k.more {
						answer.Header[fmt.Sprint("X-", i)] = []string{"100"}
					}
				})
				// Headers of its own, because the API makes them anew for each answer. Only texts that stand in the program are shared.
				a := answer
				a.Header = a.Header.Clone()
				for _, values := range a.Header {
					if values[0][0] >= '0' && values[0][0] <= '9' {
						values[0] = strings.Clone(values[0])
					}
				}
				return a
			})
			header := http.Header{"Accept-Encoding": {encoding}}
			first := ask(t.Context(), New(Parts{Live: NewLive(all, 0), MaxSearch: config.NoLimit, Log: slog.New(slog.DiscardHandler), API: maker}), fmt.Sprintf(k.target, 0), header)
			name := fmt.Sprintf("%.40s %s, %d bytes, %d headers", k.target, encoding, len(first.Body), len(first.Header))
			if first.Status != 200 {
				t.Fatalf("%s: %d", name, first.Status)
			}
			if encoding == "gzip" && first.Header.Get("Content-Encoding") == "" {
				continue // Too short for that, so it is the same as before.
			}
			// Room for 24 of them at least, because a single one may not take more than a sixteenth.
			most := max(1<<20, 24*len(first.Body))
			s := New(Parts{Live: NewLive(all, int64(most)), MaxSearch: config.NoLimit, Log: slog.New(slog.DiscardHandler), API: maker})
			before := inUse()
			// Twice what there is room for, so that everything is replaced.
			for i := range most * 2 / (len(first.Body) + len(k.target) + 700) {
				// As net/http gives it: a part of the whole first line.
				line := "GET " + fmt.Sprintf(k.target, i) + " HTTP/1.1"
				ask(t.Context(), s, line[len("GET "):len(line)-len(" HTTP/1.1")], header)
			}
			share := float64(inUse()-before) / float64(most)
			t.Logf("%3.0f%% %s", share*100, name)
			if share > 1.1 || share < 0.7 {
				t.Errorf("%s: it takes %.0f%% of what it may", name, share*100)
			}
			runtime.KeepAlive(s)
		}
	}
}
