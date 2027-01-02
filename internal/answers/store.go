package answers

import (
	"container/list"
	"net/http"
	"sync"
)

// Key is an address as the visitor wrote it, and whether the answer is compressed. So both forms of an answer are entries of their own, and the one that nobody asks for takes no room.
type Key struct {
	Target string
	Gzip   bool
}

// Store makes each answer once and keeps it while there is room. It has no way to forget: new prices get a new store, and the old one disappears with the old cards.
//
// What was asked for once is the first to go. Otherwise somebody who makes addresses up would push out what everybody asks for.
type Store struct {
	most int64 // bytes

	lock        sync.Mutex
	kept        map[Key]*list.Element // Each holds an *entry, in one of these two lists. The one used last is in front.
	once, often list.List
	bytes       int64 // of both lists
	oftenBytes  int64
	underway    map[Key]*making
}

type entry struct {
	key     Key
	answer  Answer
	bytes   int64
	isOften bool
}

// making is an answer that is not ready. Whoever wants the same waits for it.
type making struct {
	done   chan struct{} // Closed at the end. Only then may the others be read.
	isMade bool
	answer Answer
}

// perEntry is what an entry takes besides its address, its headers and its content: itself, and the places in the map and the list. TestMemoryOfKeptAnswers in internal/server fails when this or headerBytes is no longer true.
const perEntry = 300

// headerBytes is what the headers take. Most of it is Go's map, which has room for 8, 16, 32 and so on, and above 8 leaves an eighth of it free. A place takes up to 48 bytes with what belongs to it.
// The names are texts of the program and take nothing.
func headerBytes(h http.Header) int {
	places := 8
	for len(h) > places || places > 8 && len(h) > places/8*7 {
		places *= 2
	}
	n := places * 48
	for _, values := range h {
		for _, value := range values {
			n += 16 + len(value) // 16 for the place in the list of values
		}
	}
	return n
}

func NewStore(most int64) *Store {
	return &Store{most: most, kept: map[Key]*list.Element{}, underway: map[Key]*making{}}
}

// GetOrMake gives the kept answer, or lets makeIt bring one, which also says whether it may be kept. However many ask at the same time, it runs once, and all get what it brings, also a refusal.
// makeIt runs in the goroutine of the first who asks, and must not end when that visitor leaves. When it panics, the next who asks tries again.
func (s *Store) GetOrMake(key Key, makeIt func() (a Answer, mayKeep bool)) Answer {
	s.lock.Lock()
	if at, ok := s.kept[key]; ok {
		s.used(at)
		answer := at.Value.(*entry).answer
		s.lock.Unlock()
		return answer
	}
	if other, ok := s.underway[key]; ok {
		s.lock.Unlock()
		// Not ended by leaving either: somebody who only closed their own direction still wants the answer.
		<-other.done
		if !other.isMade {
			panic("answers: the answer that others waited for was not made")
		}
		return other.answer
	}
	mine := &making{done: make(chan struct{})}
	s.underway[key] = mine
	s.lock.Unlock()

	var fresh *entry
	defer func() {
		s.lock.Lock()
		defer s.lock.Unlock()
		delete(s.underway, key)
		if fresh != nil {
			s.keep(fresh)
		}
		close(mine.done)
	}()
	answer, mayKeep := makeIt()
	if mayKeep {
		if fresh = s.entryOf(key, answer); fresh != nil {
			answer = fresh.answer
		}
	}
	mine.answer, mine.isMade = answer, true
	return answer
}

// entryOf is nil for an answer that is too large: no single one may push out a large part of the others.
func (s *Store) entryOf(key Key, a Answer) *entry {
	// Go hands out memory in fixed sizes, so an address can take an eighth more than it is long.
	besides := perEntry + headerBytes(a.Header) + len(key.Target) + len(key.Target)/8
	if int64(besides+len(a.Body)) > s.most/16 {
		return nil
	}
	// A copy, because the content was written into a larger piece of memory. Here cap says how much Go gave.
	a.Body = append([]byte(nil), a.Body...)
	return &entry{key: key, answer: a, bytes: int64(besides + cap(a.Body))}
}

func (s *Store) keep(e *entry) {
	s.kept[e.key] = s.once.PushFront(e)
	s.bytes += e.bytes
	for s.bytes > s.most {
		// There is always one: those asked for often get no more than four fifths of the room, and the new one is smaller than the rest.
		oldest := s.once.Remove(s.once.Back()).(*entry)
		delete(s.kept, oldest.key)
		s.bytes -= oldest.bytes
	}
}

func (s *Store) used(at *list.Element) {
	e := at.Value.(*entry)
	if e.isOften {
		s.often.MoveToFront(at)
		return
	}
	s.once.Remove(at)
	e.isOften = true
	s.kept[e.key] = s.often.PushFront(e)
	s.oftenBytes += e.bytes
	for s.oftenBytes > s.most/5*4 {
		// Back among the others, where it has one more chance.
		last := s.often.Remove(s.often.Back()).(*entry)
		last.isOften = false
		s.kept[last.key] = s.once.PushFront(last)
		s.oftenBytes -= last.bytes
	}
}
