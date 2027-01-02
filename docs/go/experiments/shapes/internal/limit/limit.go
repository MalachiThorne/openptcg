// Package limit keeps one visitor from holding up the others.
package limit

import (
	"context"
	"net/netip"
	"time"
)

// Visitor is one IPv4 address or one IPv6 network. Only VisitorOf makes it.
type Visitor struct{ prefix netip.Prefix }

// VisitorOf reads the last address of all lines of the header, or the connection's own.
func VisitorOf(headerLines []string, connection netip.AddrPort) Visitor { panic("sketch") }

type Visitors struct{}

func New(perMinute int, busy time.Duration, now func() time.Time) *Visitors { panic("sketch") }

// Begin counts a request. wait is 0 when it is allowed. Every allowed one needs Done.
func (v *Visitors) Begin(who Visitor) (wait time.Duration, t *Turn) { panic("sketch") }

// Turn is one allowed request.
type Turn struct{}

func (t *Turn) Worked(d time.Duration)     { panic("sketch") }
func (t *Turn) Headers() map[string]string { panic("sketch") }
func (t *Turn) Done()                      { panic("sketch") }

// Slots lets as many requests calculate at once as there are cores.
type Slots struct{}

func NewSlots(n int) *Slots { panic("sketch") }

// Take waits for a slot and returns the function that gives it back.
func (s *Slots) Take(ctx context.Context) (release func(), err error) { panic("sketch") }
