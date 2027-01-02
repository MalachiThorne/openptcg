// Package answers has the finished answer. Keeping answers within a fixed memory comes with issue 109.
package answers

import "net/http"

// Answer is complete before anybody gets a byte of it. It never changes.
type Answer struct {
	Status int
	Header http.Header // empty for an answer without content
	Body   []byte
}
