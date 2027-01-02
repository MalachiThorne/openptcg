// Package config reads the settings once, at the start.
package config

import "time"

// Images says which shop of pictures the cards point to.
type Images string

type Config struct {
	Address, PublicURL, DataDir, PricesDir, Version string
	Images                                          Images
	History                                         bool
	RateLimit, Cores                                int
	MaxVisitor, MaxSearch, MaxStall                 time.Duration
	AnswerMemory                                    int64
}

// Load names the setting in its error. It is the only place that reads the environment.
func Load(getenv func(string) string) (Config, error) { panic("sketch") }
