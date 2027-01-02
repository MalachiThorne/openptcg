// Package answers has the finished answer, and keeps those that will be asked for again within a fixed memory.
package answers

import "net/http"

// Answer is complete before anybody gets a byte of it. It never changes.
type Answer struct {
	Status int
	Header http.Header // empty for an answer without content
	Body   []byte
}
