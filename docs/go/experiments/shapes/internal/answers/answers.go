// Package answers keeps finished answers within a fixed memory.
package answers

import "net/http"

// Answer is complete before anybody gets a byte of it. It never changes.
type Answer struct {
	Status int
	Header http.Header
	Body   []byte
}

// Key is an address together with the compression that was asked for.
type Key struct {
	Target string
	Gzip   bool
}

type Store struct{}

func New(maxBytes int64) *Store { panic("sketch") }

// GetOrMake runs make once, however many ask at the same time.
func (s *Store) GetOrMake(key Key, make func() Answer) Answer { panic("sketch") }
