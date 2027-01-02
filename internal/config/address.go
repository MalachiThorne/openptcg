package config

import (
	"errors"
	"net/netip"
	"net/url"
	"strconv"
	"strings"
	"unicode/utf8"
)

// fullAddress says whether a browser could open this address, by the same rules as JavaScript's URL (https://url.spec.whatwg.org/#host-parsing).
// Go's net/url would take http://10.0.0.256 and refuse http://cards.example/100%.
// Not checked is whether a name with other letters than a to z is allowed in the internet. That needs a large table, and the mistake shows at the first try.
func fullAddress(text string) bool {
	text = strings.NewReplacer("\t", "", "\n", "", "\r", "").Replace(strings.TrimFunc(text, func(c rune) bool { return c <= ' ' }))
	scheme, rest, found := strings.Cut(text, "://")
	if !found || !sameASCII(scheme, "http") && !sameASCII(scheme, "https") {
		return false
	}
	rest = strings.TrimLeft(rest, `/\`)
	if end := strings.IndexAny(rest, `/\?#`); end >= 0 {
		rest = rest[:end]
	}
	// What is before the last @ is a name and a password.
	host := rest[strings.LastIndex(rest, "@")+1:]
	if colon := strings.LastIndex(host, ":"); colon > strings.LastIndex(host, "]") {
		if !isPort(host[colon+1:]) {
			return false
		}
		host = host[:colon]
	}
	if inner, ok := strings.CutPrefix(host, "["); ok {
		inner, closed := strings.CutSuffix(inner, "]")
		ip, err := netip.ParseAddr(inner)
		return closed && err == nil && ip.Is6() && ip.Zone() == ""
	}
	host, err := url.PathUnescape(host)
	return err == nil && isHost(host)
}

func sameASCII(text, small string) bool {
	return len(text) == len(small) && strings.ToLower(text) == small
}

func isPort(text string) bool {
	if strings.Trim(text, "0123456789") != "" {
		return false
	}
	n, err := strconv.ParseUint("0"+text, 10, 64)
	return err == nil && n <= 65535
}

func isHost(host string) bool {
	if host == "" || !utf8.ValidString(host) || strings.ContainsFunc(host, func(c rune) bool {
		return c <= ' ' || c == 0x7F || strings.ContainsRune(`#/:<>?@[\]^|%`, c)
	}) {
		return false
	}
	// A name whose last part is a number has to be an IPv4 address.
	parts := strings.Split(strings.TrimSuffix(host, "."), ".")
	last := parts[len(parts)-1]
	_, isNumber := ipv4Part(last)
	if !isNumber && (last == "" || strings.Trim(last, "0123456789") != "") {
		return true
	}
	if len(parts) > 4 {
		return false
	}
	for i, part := range parts {
		n, ok := ipv4Part(part)
		largest := uint64(255)
		// The last part fills all that is missing: 127.1 is 127.0.0.1.
		if i == len(parts)-1 {
			largest = 1<<(8*(5-len(parts))) - 1
		}
		if !ok || n > largest {
			return false
		}
	}
	return true
}

// ipv4Part reads 10, 0x0a and 012, which are all ten. A number that is too large stays a number.
func ipv4Part(text string) (uint64, bool) {
	base, digits, allowed := 10, text, "0123456789"
	if len(text) > 1 && text[0] == '0' {
		base, digits, allowed = 8, text[1:], "01234567"
		if digits[0] == 'x' || digits[0] == 'X' {
			base, digits, allowed = 16, digits[1:], "0123456789abcdefABCDEF"
			if digits == "" {
				return 0, true
			}
		}
	}
	if digits == "" || strings.Trim(digits, allowed) != "" {
		return 0, false
	}
	// Only too many digits can go wrong, and then it gives the largest number there is.
	n, err := strconv.ParseUint(digits, base, 64)
	return n, err == nil || errors.Is(err, strconv.ErrRange)
}
