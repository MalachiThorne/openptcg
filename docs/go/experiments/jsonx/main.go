package main

import (
	"bufio"
	"bytes"
	"encoding/json"
	"fmt"
	"math"
	"os"
	"strconv"
	"strings"
)

func read(name string, to any) {
	b, _ := os.ReadFile(os.Args[1] + "/" + name)
	if err := json.Unmarshal(b, to); err != nil {
		panic(err)
	}
}
func encode(v any) string {
	var b bytes.Buffer
	e := json.NewEncoder(&b)
	e.SetEscapeHTML(false)
	if err := e.Encode(v); err != nil {
		return "ERROR " + err.Error()
	}
	return strings.TrimSuffix(b.String(), "\n")
}

// The structs somebody would write first.
type attack struct {
	Name   string   `json:"name"`
	Cost   []string `json:"cost"`
	Energy int      `json:"convertedEnergyCost"`
	Damage string   `json:"damage"`
	Text   string   `json:"text"`
}

// An object that keeps its order: what the port needs.
func ordered(d *json.Decoder, b *bytes.Buffer) {
	t, err := d.Token()
	if err != nil {
		panic(err)
	}
	switch t := t.(type) {
	case json.Delim:
		b.WriteByte(byte(t))
		for i := 0; d.More(); i++ {
			if i > 0 {
				b.WriteByte(',')
			}
			if t == '{' {
				ordered(d, b)
				b.WriteByte(':')
			}
			ordered(d, b)
		}
		e, _ := d.Token()
		b.WriteByte(byte(e.(json.Delim)))
	default:
		b.WriteString(encode(t))
	}
}
func main() {
	f, _ := os.Open(os.Args[1] + "/cards.jsonl")
	s := bufio.NewScanner(f)
	s.Buffer(nil, 1<<24)
	n, mapBad, structBad, orderedBad, escaped := 0, 0, 0, 0, 0
	for s.Scan() {
		n++
		line := s.Text()
		var m map[string]any
		json.Unmarshal(s.Bytes(), &m)
		if encode(m) != line {
			mapBad++
		}
		var c struct {
			Attacks json.RawMessage `json:"attacks"`
		}
		json.Unmarshal(s.Bytes(), &c)
		if c.Attacks != nil {
			var a []attack
			json.Unmarshal(c.Attacks, &a)
			if encode(a) != string(c.Attacks) {
				structBad++
			}
		}
		var b bytes.Buffer
		ordered(json.NewDecoder(strings.NewReader(line)), &b)
		if b.String() != line {
			orderedBad++
		}
		if plain, _ := json.Marshal(json.RawMessage(line)); string(plain) != line {
			escaped++
		}
	}
	fmt.Println(n, "cards. Different bytes with map[string]any:", mapBad, "| attacks as a struct:", structBad, "| default Marshal escaping:", escaped, "| ordered:", orderedBad)
	var units []string
	read("units.json", &units)
	bad := []string{}
	for i, want := range units {
		if i >= 0xd800 && i < 0xe000 {
			continue
		}
		if got := encode(string(rune(i))); got != want {
			bad = append(bad, fmt.Sprintf("U+%04X JS %q Go %q", i, want, got))
		}
	}
	fmt.Println("characters written differently:", len(bad), bad)
	var lone string
	json.Unmarshal([]byte(units[0xd800]), &lone)
	fmt.Printf("half a surrogate pair: JS %s Go %s\n", units[0xd800], encode(lone))
	var numbers [][]string
	read("numbers.json", &numbers)
	wrong, wrongText := 0, 0
	for _, x := range numbers {
		bits, _ := strconv.ParseUint(x[0], 10, 64)
		v := math.Float64frombits(bits)
		if got := encode(v); got != x[1] {
			wrong++
			if wrong < 6 {
				fmt.Println("  number JS", x[1], "Go", got)
			}
		}
		if got := strconv.FormatFloat(v, 'g', -1, 64); got != x[2] {
			wrongText++
		}
	}
	fmt.Println("numbers:", len(numbers), "encoding/json differs:", wrong, "| strconv 'g' differs:", wrongText)
	var texts [][]string
	read("texts.json", &texts)
	for _, t := range texts {
		v, err := strconv.ParseFloat(t[0], 64)
		got := "NaN"
		if err == nil || math.IsInf(v, 0) {
			got = strings.Replace(encode(v), "ERROR json: unsupported value: ", "", 1)
		}
		if got != t[1] {
			fmt.Printf("  Number(%q): JS %s, ParseFloat %s\n", t[0], t[1], got)
		}
	}
	w, _ := json.Marshal(map[string]any{"a": []string(nil), "b": []string{}, "c": map[string]int(nil)})
	fmt.Println("nil slice, empty slice, nil map:", string(w))
}
