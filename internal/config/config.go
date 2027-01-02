// Package config reads the settings once, at the start. It is the only place that looks at the environment:
// everybody else gets a checked value and does not check it again.
package config

import (
	"crypto/sha256"
	"crypto/subtle"
	"fmt"
	"math"
	"net"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"time"
	"unicode"
	"unicode/utf16"
)

// Images says which shop of pictures the cards point to.
type Images string

const (
	OriginalImages Images = "original"
	TCGdexImages   Images = "tcgdex"
)

// NoLimit is longer than anything can take, so nobody has to ask whether there is a limit.
const NoLimit time.Duration = math.MaxInt64

// Config is every setting of the server, checked.
type Config struct {
	Address        string // where the server listens, such as ":3000"
	PublicURL      string // without a slash at the end
	MetricsAddress string // empty: the numbers about use are off
	Images         Images
	Prices         bool // download prices regularly
	History        bool
	Japanese       bool
	DataDir        string
	PricesDir      string // a full path
	TCGCSVURL      string
	CardmarketURL  string
	RateLimit      int           // requests a minute for one visitor. 0: no limit
	MaxVisitor     time.Duration // 0: no limit
	MaxSearch      time.Duration // NoLimit when there is none
	MaxStall       time.Duration // 0: no limit
	SkipLimitKey   Key
	ClientIPHeader string // in small letters. Empty: nobody is trusted to say where a visitor comes from
	AnswerMemory   int64  // bytes
	Version        string
}

// Key is the secret that lifts the limit for our own tests. Only its fingerprint is kept, so no log and no error can show it.
type Key struct {
	fingerprint [sha256.Size]byte
	set         bool
}

// Matches says whether a visitor sent the key. It always takes the same time, so the key cannot be guessed letter by letter.
func (k Key) Matches(sent string) bool {
	given := sha256.Sum256([]byte(sent))
	return k.set && subtle.ConstantTimeCompare(given[:], k.fingerprint[:]) == 1
}

// Load names the setting in its error. With several mistakes it names the one that the TypeScript version names.
func Load(getenv func(string) string) (Config, error) {
	r := reader{getenv: getenv}
	c := Config{DataDir: "data"}
	c.MaxSearch = r.milliseconds("MAX_SEARCH_MS", 1000)
	if c.MaxSearch == 0 {
		c.MaxSearch = NoLimit
	}
	c.TCGCSVURL = r.address("TCGCSV_URL", "https://tcgcsv.com")
	c.CardmarketURL = r.address("CARDMARKET_URL", "https://downloads.s3.cardmarket.com/productCatalog/priceGuide/price_guide_6.json")
	port := r.port("PORT", 3000)
	c.Address = ":" + port
	c.PublicURL = r.address("PUBLIC_URL", "http://localhost:"+port)
	c.Images = Images(r.choice("IMAGE_SOURCE", "original", "original", "tcgdex"))
	c.Prices = r.choice("PRICES", "on", "on", "off") == "on"
	c.History = r.choice("HISTORY", "off", "on", "off") == "on"
	c.Japanese = r.choice("JAPANESE", "on", "on", "off") == "on"
	if r.text("METRICS_PORT") != "" {
		c.MetricsAddress = net.JoinHostPort(or(r.text("METRICS_HOST"), "127.0.0.1"), r.port("METRICS_PORT", 0))
	}
	c.RateLimit = int(min(r.number("RATE_LIMIT", 0), math.MaxInt))
	c.MaxVisitor = r.milliseconds("MAX_VISITOR_MS", 5000)
	c.SkipLimitKey = r.key("SKIP_LIMIT_KEY")
	c.AnswerMemory = atMost(r.number("ANSWER_MEMORY_MB", 64), 1<<20)
	c.MaxStall = r.milliseconds("MAX_STALL_MS", 120_000)
	// These three are taken as they are, also with spaces around them.
	c.ClientIPHeader = strings.ToLower(getenv("CLIENT_IP_HEADER"))
	c.Version = or(getenv("VERSION"), "dev")
	c.PricesDir = r.folder("PRICES_DIR", c.DataDir)
	if r.err != nil {
		return Config{}, r.err
	}
	return c, nil
}

// reader remembers the first mistake, so that Load reads like the list of settings.
type reader struct {
	getenv func(string) string
	err    error
}

func (r *reader) fail(err error) {
	if r.err == nil {
		r.err = err
	}
}

// text is a setting without the spaces around it. What counts as a space is what JavaScript's trim takes away, which differs from Go in two characters.
func (r *reader) text(name string) string {
	return strings.TrimFunc(r.getenv(name), func(c rune) bool { return c == '\uFEFF' || c != '\u0085' && unicode.IsSpace(c) })
}

// number refuses "60/min" and "1s". Otherwise such a limit would mean no limit at all.
func (r *reader) number(name string, usual int64) int64 {
	text := r.text(name)
	if text == "" {
		return usual
	}
	if strings.Trim(text, "0123456789") != "" {
		r.fail(fmt.Errorf("%s must be a whole number, not \"%s\"", name, text))
		return 0
	}
	// It has only digits, so the one thing that can go wrong is that it is too large. ParseInt then gives the largest number there is.
	n, err := strconv.ParseInt(text, 10, 64)
	if err != nil {
		return math.MaxInt64
	}
	return n
}

// port: 0 means any free one. The TypeScript version also stops at a port that is too large, but only after loading the cards and without naming the setting.
func (r *reader) port(name string, usual int64) string {
	n := r.number(name, usual)
	if n > 65535 {
		r.fail(fmt.Errorf("%s must be at most 65535, not \"%s\"", name, r.text(name)))
	}
	return strconv.FormatInt(n, 10)
}

func (r *reader) milliseconds(name string, usual int64) time.Duration {
	return time.Duration(atMost(r.number(name, usual), int64(time.Millisecond)))
}

// choice refuses "PRICES=no". Otherwise it would leave them on. Capitals do not matter.
func (r *reader) choice(name, usual string, allowed ...string) string {
	text := r.text(name)
	if text == "" {
		return usual
	}
	value := strings.ToLower(text)
	if !slices.Contains(allowed, value) {
		r.fail(fmt.Errorf("%s must be \"%s\", not \"%s\"", name, strings.Join(allowed, "\" or \""), text))
	}
	return value
}

// key never puts the value into the message, which ends up in the log. Hidden text that is easy to guess protects nothing.
func (r *reader) key(name string) Key {
	text := r.text(name)
	if text == "" {
		return Key{}
	}
	// JavaScript counts an emoji as two.
	if len(utf16.Encode([]rune(text))) < 32 {
		r.fail(fmt.Errorf("%s must have at least 32 characters", name))
		return Key{}
	}
	return Key{fingerprint: sha256.Sum256([]byte(text)), set: true}
}

// address refuses "api.example.com" and "localhost:3000". Every link in the answers would lead nowhere.
func (r *reader) address(name, usual string) string {
	text := r.text(name)
	if text == "" {
		return usual
	}
	if !fullAddress(text) {
		r.fail(fmt.Errorf("%s must be a full web address, such as https://api.example.com, not \"%s\"", name, text))
		return ""
	}
	return strings.TrimRight(text, "/")
}

func (r *reader) folder(name, usual string) string {
	path, err := filepath.Abs(or(r.getenv(name), usual))
	if err != nil {
		r.fail(fmt.Errorf("finding the folder %s: %w", name, err))
	}
	return path
}

func or(text, usual string) string {
	if text == "" {
		return usual
	}
	return text
}

// atMost multiplies, and stays at the largest number instead of beginning again below zero.
func atMost(n, unit int64) int64 {
	if n > math.MaxInt64/unit {
		return math.MaxInt64
	}
	return n * unit
}
