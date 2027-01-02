package api

import (
	"errors"
	"net/http"
	"net/netip"
	"strconv"
	"strings"
	"unicode/utf8"

	"golang.org/x/text/encoding/unicode"
)

// Question is a request whose address has been read. Nothing behind it sees the raw text again.
type Question struct {
	Method string
	Path   []string // without empty parts, and decoded: "a%2Fb" is one part
	Params Params
	Header http.Header // only read by OPTIONS
}

// Params keeps repeated parameters in their order: /v2 takes the first, /v1 all.
type Params []struct{ Name, Value string }

// first is empty when nobody wrote the parameter. In /v2 that is the same as writing nothing behind it.
func (p Params) first(name string) string {
	for _, param := range p {
		if param.Name == name {
			return param.Value
		}
	}
	return ""
}

// ErrBadAddress is for an address that is none. The visitor gets a 400.
var ErrBadAddress = errors.New("this is no address")

// ReadTarget reads what stands between the method and "HTTP/1.1" as a browser does, and as the version in TypeScript did with new URL() and decodeURIComponent.
// Go's net/url reads a third of all odd addresses in another way: ";", a lone "%", "\", "/../" and broken UTF-8.
func ReadTarget(method, target string, header http.Header) (Question, error) {
	for i := range len(target) {
		// Browsers write everything else with a %. Node refuses it, too.
		if target[i] <= ' ' || target[i] > '~' {
			return Question{}, ErrBadAddress
		}
	}
	target, err := withoutHost(target)
	if err != nil {
		return Question{}, err
	}
	target, _, _ = strings.Cut(target, "#")
	path, query, _ := strings.Cut(target, "?")
	q := Question{Method: method, Params: readParams(query), Header: header}
	q.Path, err = readPath(path)
	// Every other method gets the same answer at every address, so a mistake in the path does not matter there.
	if err != nil && (method == http.MethodGet || method == http.MethodHead) {
		return Question{}, err
	}
	return q, nil
}

// withoutHost takes the name of a computer away from the front, as in "http://cards.example/v2/sets" or "//cards.example/v2/sets". Which one it is does not matter, but it has to be one.
func withoutHost(target string) (string, error) {
	scheme, rest, found := strings.Cut(target, "://")
	switch {
	case found && (strings.EqualFold(scheme, "http") || strings.EqualFold(scheme, "https")):
		// Here Node allows fewer signs than after "//".
		if end := strings.IndexAny(rest, "/?#\\\"`{}"); end >= 0 && rest[end] != '/' && rest[end] != '?' {
			return "", ErrBadAddress
		}
	case len(target) >= 2 && isSlash(target[0]) && isSlash(target[1]):
		rest = target
	case target != "" && (target[0] == '/' || target[0] == '*'):
		return target, nil
	default:
		return "", ErrBadAddress
	}
	rest = strings.TrimLeft(rest, `/\`)
	end := strings.IndexAny(rest, `/\?#`)
	if end < 0 {
		end = len(rest)
	}
	if !isHost(rest[:end]) {
		return "", ErrBadAddress
	}
	return rest[end:], nil
}

func isSlash(c byte) bool { return c == '/' || c == '\\' }

// isHost finds the plain mistakes. It does not find a number that is no IP address, such as 1.2.3.4.5.
func isHost(host string) bool {
	if at := strings.LastIndexByte(host, '@'); at >= 0 {
		// A name or a password is refused, but not the sign alone.
		if user := host[:at]; user != "" && user != ":" {
			return false
		}
		host = host[at+1:]
	}
	if strings.HasPrefix(host, "[") {
		inside, port, closed := strings.Cut(host[1:], "]")
		ip, err := netip.ParseAddr(inside)
		return closed && err == nil && ip.Is6() && ip.Zone() == "" && (port == "" || port[0] == ':' && isPort(port[1:]))
	}
	name, port, _ := strings.Cut(host, ":")
	name, broken := decode(name, false)
	if broken || name == "" || !utf8.ValidString(name) || !isPort(port) {
		return false
	}
	for i := range len(name) {
		if name[i] <= ' ' || name[i] == 0x7f || strings.IndexByte(`#%/:<>?@[\]^|`, name[i]) >= 0 {
			return false
		}
	}
	return true
}

func isPort(port string) bool {
	port = strings.TrimLeft(port, "0")
	_, err := strconv.ParseUint(port, 10, 16)
	return port == "" || err == nil
}

func readPath(path string) ([]string, error) {
	var parts []string
	// Empty parts stay until the end, because ".." takes one away, too.
	for part := range strings.SplitSeq(strings.ReplaceAll(path, `\`, "/"), "/") {
		switch dots(part) {
		case 0:
			parts = append(parts, part)
		case 2:
			// The first is always the empty one before the first slash.
			if len(parts) > 1 {
				parts = parts[:len(parts)-1]
			}
		}
	}
	names := parts[:0]
	for _, part := range parts {
		name, broken := decode(part, false)
		if broken || !utf8.ValidString(name) {
			return nil, ErrBadAddress
		}
		if name != "" {
			names = append(names, name)
		}
	}
	return names, nil
}

// dots gives 1 for "." and 2 for "..", also when they are written as %2e, and 0 for everything else.
func dots(part string) int {
	if len(part) > len("%2e%2e") {
		return 0
	}
	switch strings.ReplaceAll(strings.ToLower(part), "%2e", ".") {
	case ".":
		return 1
	case "..":
		return 2
	}
	return 0
}

func readParams(query string) Params {
	if query == "" {
		return nil
	}
	params := make(Params, 0, strings.Count(query, "&")+1)
	for pair := range strings.SplitSeq(query, "&") {
		if pair == "" {
			continue
		}
		name, value, _ := strings.Cut(pair, "=")
		params = append(params, struct{ Name, Value string }{readParam(name), readParam(value)})
	}
	return params
}

// readParam never refuses anything: a lone % stays as it is, and broken UTF-8 becomes U+FFFD.
func readParam(raw string) string {
	text, _ := decode(raw, true)
	if utf8.ValidString(text) {
		return text
	}
	// Go's own way of reading UTF-8 makes more U+FFFD out of a broken letter than browsers do.
	whole, err := unicode.UTF8.NewDecoder().String(text)
	if err != nil {
		panic("replacing broken letters cannot fail: " + err.Error())
	}
	return whole
}

// decode reads %41 as "A". What is no such number stays as it is, and is reported.
func decode(raw string, plusIsSpace bool) (text string, broken bool) {
	if strings.IndexByte(raw, '%') < 0 && !(plusIsSpace && strings.IndexByte(raw, '+') >= 0) {
		return raw, false
	}
	out := make([]byte, 0, len(raw))
	for i := 0; i < len(raw); i++ {
		c := raw[i]
		switch {
		case c == '%' && i+2 < len(raw) && isHex(raw[i+1]) && isHex(raw[i+2]):
			c = fromHex(raw[i+1])<<4 | fromHex(raw[i+2])
			i += 2
		case c == '%':
			broken = true
		case c == '+' && plusIsSpace:
			c = ' '
		}
		out = append(out, c)
	}
	return string(out), broken
}

func isHex(c byte) bool { return c >= '0' && c <= '9' || c|0x20 >= 'a' && c|0x20 <= 'f' }

func fromHex(c byte) byte {
	if c <= '9' {
		return c - '0'
	}
	return c | 0x20 - 'a' + 10
}
