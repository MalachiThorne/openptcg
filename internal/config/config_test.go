package config

import (
	"bytes"
	"encoding/json"
	"fmt"
	"log/slog"
	"math"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

const key = "0123456789abcdef0123456789abcdef"

func from(settings map[string]string) func(string) string {
	return func(name string) string { return settings[name] }
}

func TestUsualValues(t *testing.T) {
	prices, err := filepath.Abs("data")
	if err != nil {
		t.Fatal(err)
	}
	usual := Config{
		Address: ":3000", PublicURL: "http://localhost:3000", Images: OriginalImages, Prices: true, Japanese: true,
		DataDir: "data", PricesDir: prices, TCGCSVURL: "https://tcgcsv.com",
		CardmarketURL: "https://downloads.s3.cardmarket.com/productCatalog/priceGuide/price_guide_6.json",
		MaxVisitor:    5 * time.Second, MaxSearch: time.Second, MaxStall: 2 * time.Minute, AnswerMemory: 64 << 20, Version: "dev",
	}
	blank := map[string]string{"METRICS_HOST": " "}
	for _, name := range []string{
		"PORT", "PUBLIC_URL", "IMAGE_SOURCE", "PRICES", "HISTORY", "JAPANESE", "METRICS_PORT", "RATE_LIMIT", "MAX_VISITOR_MS", "MAX_SEARCH_MS",
		"MAX_STALL_MS", "SKIP_LIMIT_KEY", "ANSWER_MEMORY_MB", "TCGCSV_URL", "CARDMARKET_URL",
	} {
		blank[name] = " \t"
	}
	for name, settings := range map[string]map[string]string{"nothing set": nil, "only spaces": blank} {
		if got, err := Load(from(settings)); err != nil || got != usual {
			t.Errorf("%s: got %+v, %v\nwant %+v", name, got, err, usual)
		}
	}
}

func TestValues(t *testing.T) {
	folder := t.TempDir()
	for _, test := range []struct {
		name, text string
		read       func(Config) any
		want       any
	}{
		{"RATE_LIMIT", "", func(c Config) any { return c.RateLimit }, 0},
		{"RATE_LIMIT", "60", func(c Config) any { return c.RateLimit }, 60},
		// JavaScript takes U+FEFF as a space.
		{"RATE_LIMIT", "\uFEFF 060\u00A0", func(c Config) any { return c.RateLimit }, 60},
		{"RATE_LIMIT", strings.Repeat("9", 30), func(c Config) any { return c.RateLimit }, math.MaxInt},
		{"PORT", "0", func(c Config) any { return c.Address + " " + c.PublicURL }, ":0 http://localhost:0"},
		{"PORT", "08080", func(c Config) any { return c.Address + " " + c.PublicURL }, ":8080 http://localhost:8080"},
		{"PORT", "65535", func(c Config) any { return c.Address }, ":65535"},
		{"PRICES", "on", func(c Config) any { return c.Prices }, true},
		{"PRICES", "off", func(c Config) any { return c.Prices }, false},
		{"PRICES", "Off", func(c Config) any { return c.Prices }, false},
		{"PRICES", " OFF ", func(c Config) any { return c.Prices }, false},
		{"HISTORY", "on", func(c Config) any { return c.History }, true},
		{"JAPANESE", "off", func(c Config) any { return c.Japanese }, false},
		{"IMAGE_SOURCE", "TCGdex", func(c Config) any { return c.Images }, TCGdexImages},
		{"PUBLIC_URL", "https://cards.example/", func(c Config) any { return c.PublicURL }, "https://cards.example"},
		{"PUBLIC_URL", " HTTPS://Cards.example/a// ", func(c Config) any { return c.PublicURL }, "HTTPS://Cards.example/a"},
		{"PUBLIC_URL", "http://10.0.0.5:3000/cards", func(c Config) any { return c.PublicURL }, "http://10.0.0.5:3000/cards"},
		{"TCGCSV_URL", "http://127.0.0.1:4999/", func(c Config) any { return c.TCGCSVURL }, "http://127.0.0.1:4999"},
		{"CARDMARKET_URL", "http://127.0.0.1:4999/a.json", func(c Config) any { return c.CardmarketURL }, "http://127.0.0.1:4999/a.json"},
		{"METRICS_PORT", "9100", func(c Config) any { return c.MetricsAddress }, "127.0.0.1:9100"},
		{"METRICS_PORT", "0", func(c Config) any { return c.MetricsAddress }, "127.0.0.1:0"},
		// Nobody wants the numbers about use without saying where.
		{"METRICS_HOST", "0.0.0.0", func(c Config) any { return c.MetricsAddress }, ""},
		{"MAX_SEARCH_MS", "0", func(c Config) any { return c.MaxSearch }, NoLimit},
		{"MAX_SEARCH_MS", "250", func(c Config) any { return c.MaxSearch }, 250 * time.Millisecond},
		{"MAX_VISITOR_MS", "0", func(c Config) any { return c.MaxVisitor }, time.Duration(0)},
		{"MAX_STALL_MS", strings.Repeat("9", 18), func(c Config) any { return c.MaxStall }, NoLimit},
		{"ANSWER_MEMORY_MB", "0", func(c Config) any { return c.AnswerMemory }, int64(0)},
		{"ANSWER_MEMORY_MB", "3", func(c Config) any { return c.AnswerMemory }, int64(3 << 20)},
		{"ANSWER_MEMORY_MB", strings.Repeat("9", 18), func(c Config) any { return c.AnswerMemory }, int64(math.MaxInt64)},
		{"CLIENT_IP_HEADER", "X-Real-IP", func(c Config) any { return c.ClientIPHeader }, "x-real-ip"},
		{"VERSION", "5150ea9f00d1", func(c Config) any { return c.Version }, "5150ea9f00d1"},
		{"PRICES_DIR", folder + "/prices/../x/", func(c Config) any { return c.PricesDir }, filepath.Join(folder, "x")},
	} {
		c, err := Load(from(map[string]string{test.name: test.text}))
		if err != nil {
			t.Errorf("%s=%q: %v", test.name, test.text, err)
		} else if got := test.read(c); got != test.want {
			t.Errorf("%s=%q: got %v, want %v", test.name, test.text, got, test.want)
		}
	}
	both, err := Load(from(map[string]string{"METRICS_PORT": "9100", "METRICS_HOST": " ::1 "}))
	if err != nil || both.MetricsAddress != "[::1]:9100" {
		t.Errorf("got %q, %v", both.MetricsAddress, err)
	}
}

// The words of src/settings.ts, letter by letter.
func TestMistakesStopTheStart(t *testing.T) {
	const wholeNumber, address = ` must be a whole number, not "%s"`, ` must be a full web address, such as https://api.example.com, not "%s"`
	type mistake struct{ name, text, want string }
	tests := []mistake{
		{"PRICES", "no", `PRICES must be "on" or "off", not "no"`},
		{"PRICES", " No ", `PRICES must be "on" or "off", not "No"`},
		{"HISTORY", "1", `HISTORY must be "on" or "off", not "1"`},
		{"JAPANESE", "yes", `JAPANESE must be "on" or "off", not "yes"`},
		{"IMAGE_SOURCE", "mine", `IMAGE_SOURCE must be "original" or "tcgdex", not "mine"`},
		{"SKIP_LIMIT_KEY", "short", "SKIP_LIMIT_KEY must have at least 32 characters"},
		{"SKIP_LIMIT_KEY", key[1:] + "  ", "SKIP_LIMIT_KEY must have at least 32 characters"},
		{"PORT", "65536", `PORT must be at most 65535, not "65536"`},
		{"METRICS_PORT", "70000", `METRICS_PORT must be at most 65535, not "70000"`},
	}
	for _, text := range []string{"60/min", "1s", "-1", "NaN", "1e3", "1.5", "+1", "0x10", "1_000", "١", "\u00851"} {
		tests = append(tests, mistake{"RATE_LIMIT", text, fmt.Sprintf("RATE_LIMIT"+wholeNumber, text)})
	}
	for _, name := range []string{"PORT", "METRICS_PORT", "MAX_VISITOR_MS", "MAX_SEARCH_MS", "MAX_STALL_MS", "ANSWER_MEMORY_MB"} {
		tests = append(tests, mistake{name, "x", fmt.Sprintf(name+wholeNumber, "x")})
	}
	for _, text := range []string{"cards.example", "cards.example:3000", "localhost:3000", "ftp://cards.example", "https://"} {
		tests = append(tests, mistake{"PUBLIC_URL", text, fmt.Sprintf("PUBLIC_URL"+address, text)})
	}
	for _, name := range []string{"TCGCSV_URL", "CARDMARKET_URL"} {
		tests = append(tests, mistake{name, "x", fmt.Sprintf(name+address, "x")})
	}
	for _, test := range tests {
		c, err := Load(from(map[string]string{test.name: test.text}))
		if err == nil || err.Error() != test.want {
			t.Errorf("%s=%q: got %v, want %s", test.name, test.text, err, test.want)
		}
		if c != (Config{}) {
			t.Errorf("%s=%q: there are settings besides the error", test.name, test.text)
		}
	}
}

// Whoever repairs one mistake after the other meets them in the same order as in the TypeScript version.
func TestTheFirstMistakeIsNamed(t *testing.T) {
	order := []string{
		"MAX_SEARCH_MS", "TCGCSV_URL", "CARDMARKET_URL", "PORT", "PUBLIC_URL", "IMAGE_SOURCE", "PRICES", "HISTORY", "JAPANESE", "METRICS_PORT",
		"RATE_LIMIT", "MAX_VISITOR_MS", "SKIP_LIMIT_KEY", "ANSWER_MEMORY_MB", "MAX_STALL_MS",
	}
	settings := map[string]string{}
	for _, name := range order {
		settings[name] = "x"
	}
	for _, name := range order {
		if _, err := Load(from(settings)); err == nil || !strings.HasPrefix(err.Error(), name+" must ") {
			t.Errorf("got %v, want a mistake in %s", err, name)
		}
		delete(settings, name)
	}
	if _, err := Load(from(settings)); err != nil {
		t.Error(err)
	}
}

func TestNothingShowsTheKey(t *testing.T) {
	c, err := Load(from(map[string]string{"SKIP_LIMIT_KEY": " " + key + " "}))
	if err != nil {
		t.Fatal(err)
	}
	var log bytes.Buffer
	slog.New(slog.NewTextHandler(&log, nil)).Info("settings", "all", c, "key", c.SkipLimitKey)
	slog.New(slog.NewJSONHandler(&log, nil)).Info("settings", "all", c, "key", c.SkipLimitKey)
	if err := json.NewEncoder(&log).Encode(c); err != nil {
		t.Fatal(err)
	}
	for _, verb := range []string{"%v", "%+v", "%#v", "%s", "%q", "%x", "%d"} {
		fmt.Fprintf(&log, verb+verb, c, &c)
	}
	for _, shown := range []string{key, key[:8], fmt.Sprintf("%x", key)} {
		if strings.Contains(log.String(), shown) {
			t.Errorf("the key can be read in %s", log.String())
		}
	}
	for sent, want := range map[string]bool{key: true, "": false, key[1:]: false, key + " ": false} {
		if got := c.SkipLimitKey.Matches(sent); got != want {
			t.Errorf("%q: got %v, want %v", sent, got, want)
		}
	}
	if (Key{}).Matches("") || (Key{}).Matches(strings.Repeat("\x00", 32)) {
		t.Error("without a key nobody may skip the limit")
	}
	// Sixteen emojis are 32 characters in JavaScript.
	if _, err := Load(from(map[string]string{"SKIP_LIMIT_KEY": strings.Repeat("🔑", 16)})); err != nil {
		t.Error(err)
	}
}

// What URL.canParse of Node 24 says about each.
func TestFullAddress(t *testing.T) {
	for address, want := range map[string]bool{
		"http://localhost": true, "HtTpS://a": true, "http:///a": true, `http:\\a`: false, "http:/a": false, "http://a:": true, "http://a:65535/": true, "http://a:65536": false,
		"http://a:x": false, "http://:80": false, "http://me:secret@a": true, "http://me@": false, "http://a b": false, "http://a/b c": true, "http://cards.example/100%": true,
		"http://a%41": true, "http://a%2Fb": false, "http://a%zz": false, "http://a_b": true, "http://a|b": false, "http://a..b": true, "http://kärten.example": true,
		"http://[::1]:3000": true, "http://[::1": false, "http://[::1%25eth0]": false, "http://[1.2.3.4]": false, "http://[::ffff:1.2.3.4]": true, "http://[]": false,
		"http://10.0.0.256": false, "http://10.0.0.5.": true, "http://127.1": true, "http://1.2.3.4.5": false, "http://1.2.3.4.0": false, "http://a.5": false, "http://0x7f.1": true, "http://a.0x": false,
		"http://09": false, "http://4294967295": true, "http://4294967296": false, "http://99999999999999999999": false, "http://99999999999999999999*": true, "http://a?b": true, "http://?b": false, "http://a#b": true,
		"http://a\tb": true, "http://a\x01": true, "http://a\x01b": false, "http://ſ": true, "httpſ://a": false,
	} {
		if got := fullAddress(address); got != want {
			t.Errorf("%q: got %v, want %v", address, got, want)
		}
	}
}
