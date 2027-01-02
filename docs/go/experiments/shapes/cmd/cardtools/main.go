// Command cardtools prepares the cards, once a week on GitHub. It never runs on the server.
package main

import (
	"context"
	"fmt"
	"os"
	"time"

	"experiments/shapes/internal/cardtools/check"
	"experiments/shapes/internal/cardtools/folder"
	"experiments/shapes/internal/cardtools/match"
	"experiments/shapes/internal/cardtools/rules"
	"experiments/shapes/internal/cardtools/tcgplayer"
)

// Input is everything a tool may know about the world. Two versions with the same input can be compared byte for byte.
type Input struct {
	Repository, Clone, Lists string // folders
	Now                      time.Time
}

// Output is everything a tool wants to change.
type Output struct {
	Files  map[string][]byte
	Report string
}

type Tool func(context.Context, Input) (Output, error)

var (
	_ = check.Corrections
	_ = folder.Replace
	_ = match.Links
	_ = rules.Read
	_ = tcgplayer.Set
)

func main() {
	tools := map[string]Tool{"sync": nil, "sync-japanese": nil, "mapping": nil, "fill-gaps": nil, "pictures": nil, "coverage": nil, "check": nil, "update": nil}
	if len(os.Args) < 2 || tools[os.Args[1]] == nil {
		fmt.Fprintln(os.Stderr, "this tool is not built yet")
		os.Exit(2)
	}
}
