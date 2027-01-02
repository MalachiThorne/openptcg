// Package metrics counts use. It keeps no visitor's address, only a scrambled form for counting.
package metrics

import "time"

type Visit struct {
	Visitor      string // scrambled at once, as today
	Path         string
	Status       int
	Took, Waited time.Duration
	NothingFound string
	Stopped      bool
}

type Metrics struct{}

func New(version string, now func() time.Time) *Metrics { panic("sketch") }
func (m *Metrics) Visit(v Visit)                        { panic("sketch") }
func (m *Metrics) AppendText(b []byte) []byte           { panic("sketch") }
