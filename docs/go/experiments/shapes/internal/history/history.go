// Package history keeps one price for each product and day in history.db.
package history

import "context"

type (
	Shop uint8
	Day  string // 2026/12/30
)

type Point struct {
	Date  Day
	Price float64
}

type DB struct{}

func Open(dir string) (*DB, error) { panic("sketch") }
func (d *DB) Read(shop Shop, product int, from, to Day) (map[string][]Point, error) {
	panic("sketch")
}

// SaveDay can run twice for the same day and leaves the same file.
func (d *DB) SaveDay(ctx context.Context, shop Shop, day Day, prices map[int]map[string]float64) error {
	panic("sketch")
}
func (d *DB) Close() error { panic("sketch") }
