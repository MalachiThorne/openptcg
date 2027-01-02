package answers

import (
	"container/list"
	"fmt"
	"math"
	"math/rand/v2"
	"slices"
	"strings"
	"sync"
	"testing"
	"testing/synctest"
)

// sized stands in a larger piece of memory, as an answer does that was just written.
func sized(n int) Answer { return Answer{Status: 200, Body: make([]byte, n, 4*n)} }

// asker asks a store, and says whether the answer had to be made.
func asker(s *Store) func(target string, size int) (made bool) {
	return func(target string, size int) (made bool) {
		s.GetOrMake(Key{Target: target}, func() (Answer, bool) { made = true; return sized(size), true })
		return made
	}
}

// From here on, every case of test/answers.test.ts that an outsider can see. What it says about clear and version is in internal/server: new prices bring a new store.

func TestTheLeastUsedGoFirst(t *testing.T) {
	t.Parallel()
	ask := asker(NewStore(100_000))
	for i := range 20 {
		ask(fmt.Sprint("/", i), 3000)
	}
	if ask("/0", 3000) {
		t.Error("there is room for 20")
	}
	for i := 20; i < 30; i++ {
		ask(fmt.Sprint("/", i), 3000)
	}
	// The kept ones first, because asking for the other makes it anew.
	for _, c := range []struct {
		target string
		made   bool
	}{{"/0", false}, {"/29", false}, {"/1", true}} {
		if made := ask(c.target, 3000); made != c.made {
			t.Errorf("%s made again: %v", c.target, made)
		}
	}
}

func TestWhatIsNotKept(t *testing.T) {
	t.Parallel()
	for name, c := range map[string]struct {
		most   int64
		target string
		size   int
		kept   bool
	}{
		"a small one":             {100_000, "/a", 10, true},
		"a huge one":              {100_000, "/huge", 50_000, false},
		"just below a sixteenth":  {1_600_000, "/a", 98_000, true},
		"just above a sixteenth":  {1_600_000, "/a", 100_000, false},
		"a huge address":          {100_000, "/v2/" + strings.Repeat("a", 16_000), 10, false},
		"any without room":        {0, "/a", 1, false},
		"the largest room of all": {math.MaxInt64, "/a", 50_000, true},
	} {
		ask := asker(NewStore(c.most))
		if !ask(c.target, c.size) {
			t.Errorf("%s: nobody made it", name)
		}
		if kept := !ask(c.target, c.size); kept != c.kept {
			t.Errorf("%s: kept is %v", name, kept)
		}
	}
}

func TestOneAnswerForAllWhoAskAtOnce(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		s, goOn := NewStore(100_000), make(chan struct{})
		var lock sync.Mutex
		made, got := map[string]int{}, map[string]int{}
		for i := range 30 {
			target := []string{"/a", "/b", "/missing"}[i%3]
			go func() {
				a := s.GetOrMake(Key{Target: target}, func() (Answer, bool) {
					lock.Lock()
					made[target]++
					lock.Unlock()
					<-goOn
					return sized(len(target)), target != "/missing"
				})
				lock.Lock()
				defer lock.Unlock()
				got[fmt.Sprint(target, len(a.Body))]++
			}()
		}
		synctest.Wait()
		close(goOn)
		synctest.Wait()
		if want := "map[/a2:10 /b2:10 /missing8:10]"; fmt.Sprint(got) != want {
			t.Errorf("%v, not %s", got, want)
		}
		if want := "map[/a:1 /b:1 /missing:1]"; fmt.Sprint(made) != want {
			t.Errorf("made %v, not %s", made, want)
		}
		ask := asker(s)
		if ask("/a", 1) || !ask("/missing", 1) {
			t.Error("afterwards only the good ones are kept")
		}
	})
}

func TestAnAnswerThatFailsIsTriedAgain(t *testing.T) {
	t.Parallel()
	synctest.Test(t, func(t *testing.T) {
		s, goOn, ended := NewStore(100_000), make(chan struct{}), make(chan any, 5)
		for range cap(ended) {
			go func() {
				defer func() { ended <- recover() }()
				s.GetOrMake(Key{Target: "/a"}, func() (Answer, bool) { <-goOn; panic("broken") })
			}()
		}
		synctest.Wait()
		close(goOn)
		for range cap(ended) {
			// Nobody waits for ever, and nobody gets half an answer.
			if problem := <-ended; problem == nil {
				t.Error("somebody got an answer that does not exist")
			}
		}
		if ask := asker(s); !ask("/a", 10) || ask("/a", 10) {
			t.Error("the next one has to make it, and then it is kept")
		}
	})
}

func TestBothFormsAreKept(t *testing.T) {
	t.Parallel()
	s := NewStore(100_000)
	for round := range 2 {
		for _, zipped := range []bool{true, false} {
			made := false
			a := s.GetOrMake(Key{"/a", zipped}, func() (Answer, bool) { made = true; return Answer{Body: fmt.Append(nil, zipped)}, true })
			if string(a.Body) != fmt.Sprint(zipped) || made != (round == 0) {
				t.Errorf("round %d, gzip %v: %s, made %v", round, zipped, a.Body, made)
			}
		}
	}
}

// Made-up addresses are asked for once. They may take the room that is free, and not that of what people ask for again.
func TestMadeUpAddressesPushOutOnlyEachOther(t *testing.T) {
	t.Parallel()
	ask := asker(NewStore(1_000_000))
	useful := func(i int) string { return fmt.Sprint("/v2/cards/base1-", i) }
	for range 2 {
		for i := range 100 {
			ask(useful(i), 2000)
		}
	}
	for i := range 2000 {
		ask(fmt.Sprintf("/v2/types?%d%s", i, strings.Repeat("a", 15_000)), 300)
	}
	for i := range 100 {
		if ask(useful(i), 2000) {
			t.Errorf("%s was pushed out", useful(i))
		}
	}
	// And what was useful yesterday does not stay for ever.
	for i := range 1000 {
		ask(fmt.Sprint("/new/", i), 2000)
		ask(fmt.Sprint("/new/", i), 2000)
	}
	if ask("/new/999", 2000) || !ask(useful(1), 2000) {
		t.Error("the new ones have to take the place of the old")
	}
}

// Who leaves, and in which order. 17 of these answers fit, and 13 of them into the four fifths for those asked for again.
func TestTheOrderOfLeaving(t *testing.T) {
	t.Parallel()
	const size = 50_000
	s := NewStore(1_000_000)
	ask := asker(s)
	var all []string
	use := func(targets ...string) {
		for _, target := range targets {
			ask(target, size)
			all = append(all, target)
		}
	}
	for i := range 13 {
		use(fmt.Sprint("/often", i), fmt.Sprint("/often", i))
	}
	use("/once0", "/once1")
	// The oldest is used again, so the next one has to make room for the new one: among those asked for once, and in front of them.
	use("/often0", "/often13", "/often13")
	var left []string
	for i := range 6 {
		use(fmt.Sprint("/new", i))
		for _, target := range all {
			if _, ok := s.kept[Key{Target: target}]; !ok && !slices.Contains(left, target) {
				left = append(left, target)
			}
		}
	}
	if want := []string{"/once0", "/once1", "/often1", "/new0", "/new1"}; !slices.Equal(left, want) {
		t.Errorf("%v left, not %v", left, want)
	}
}

// After any use by many at once, the sums are right and no list is longer than it may be.
func TestTheSumsAfterRandomUse(t *testing.T) {
	t.Parallel()
	for _, most := range []int64{0, 1, 13_000, 100_000, 1 << 20} {
		s := NewStore(most)
		var visitors sync.WaitGroup
		for seed := range uint64(8) {
			visitors.Go(func() {
				chance := rand.New(rand.NewPCG(seed, 1))
				for range 5000 {
					// Few are asked for often, and many seldom.
					n := int(chance.ExpFloat64() * 100)
					size, mayKeep := n*37%7000, chance.IntN(10) > 0
					if a := s.GetOrMake(Key{fmt.Sprint(n), n%2 == 0}, func() (Answer, bool) { return sized(size), mayKeep }); len(a.Body) != size {
						t.Errorf("%d bytes, not %d", len(a.Body), size)
					}
				}
			})
		}
		visitors.Wait()
		sum := func(l *list.List, isOften bool) (bytes int64) {
			for at := l.Front(); at != nil; at = at.Next() {
				e := at.Value.(*entry)
				bytes += e.bytes
				if e.isOften != isOften || s.kept[e.key] != at {
					t.Errorf("room for %d: %v is not where it should be", most, e.key)
				}
			}
			return bytes
		}
		once, often := sum(&s.once, false), sum(&s.often, true)
		if once+often != s.bytes || often != s.oftenBytes || s.once.Len()+s.often.Len() != len(s.kept) || len(s.underway) != 0 {
			t.Errorf("room for %d: %d and %d bytes, counted %d and %d, %d kept, %d underway", most, once, often, s.bytes, s.oftenBytes, len(s.kept), len(s.underway))
		}
		if s.bytes > most || often > most/5*4 {
			t.Errorf("room for %d: %d bytes, and %d of them asked for again", most, s.bytes, often)
		}
		if most >= 100_000 && (once == 0 || often == 0) {
			t.Errorf("room for %d: the test uses only one of the lists", most)
		}
	}
}
