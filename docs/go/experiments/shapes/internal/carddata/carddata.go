// Package carddata downloads the source cards at the first start.
package carddata

import (
	"context"
	"net/http"
)

// Ensure leaves complete cards in dir, or the older ones and an error.
func Ensure(ctx context.Context, client *http.Client, dir string) error { panic("sketch") }
