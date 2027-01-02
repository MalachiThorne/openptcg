package text

import (
	"math"
	"math/big"
	"strconv"
	"strings"
	"unicode"
)

// IsSpace is JavaScript's \s. Go's own list has U+0085 in it and U+FEFF not, which two flavour texts contain.
func IsSpace(c rune) bool {
	return c == '\uFEFF' || c != '\u0085' && unicode.IsSpace(c)
}

// TrimSpace is JavaScript's trim.
func TrimSpace(typed string) string { return strings.TrimFunc(typed, IsSpace) }

// JSNumber is what JavaScript's Number makes of a text. What is no number becomes NaN, and nothing at all becomes 0.
func JSNumber(typed string) float64 {
	typed = TrimSpace(typed)
	if typed == "" {
		return 0
	}
	if len(typed) > 1 && typed[0] == '0' {
		switch typed[1] {
		case 'x', 'X':
			return whole(typed[2:], 16, "0123456789abcdefABCDEF")
		case 'o', 'O':
			return whole(typed[2:], 8, "01234567")
		case 'b', 'B':
			return whole(typed[2:], 2, "01")
		}
	}
	unsigned := typed
	if typed[0] == '+' || typed[0] == '-' {
		unsigned = typed[1:]
	}
	// ParseFloat also takes inf, nan, 0x1p4 and 1_000, which are no numbers in JavaScript.
	if unsigned != "Infinity" && strings.Trim(unsigned, "0123456789.eE+-") != "" {
		return math.NaN()
	}
	n, err := strconv.ParseFloat(typed, 64)
	// Too large is no mistake: then n is already Infinity, as in JavaScript.
	if err != nil && !math.IsInf(n, 0) {
		return math.NaN()
	}
	return n
}

// whole reads digits of another base than ten, as many as there are.
func whole(digits string, base int, allowed string) float64 {
	if digits == "" || strings.Trim(digits, allowed) != "" {
		return math.NaN()
	}
	n, _ := new(big.Int).SetString(digits, base)
	float, _ := new(big.Float).SetInt(n).Float64()
	return float
}
