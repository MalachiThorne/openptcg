package cards

import (
	"errors"
	"regexp"
	"slices"
	"strings"

	"github.com/malachithorne/openptcg/internal/jsonvalue"
)

// homePlay has the sets with their own card backs, sold for play at home. Their cards may not be used in tournaments, even when the same card is legal from another set.
var homePlay = map[ID]bool{"clv": true, "clc": true, "clb": true, "mfb": true}

// marks are the regulation marks allowed in the Standard format.
type marks map[string]bool

// marksIn reads rules/standard.json. A slip in it stops the start, because it would take thousands of cards out of Standard.
func marksIn(file jsonvalue.Value) (marks, error) {
	allowed, slip := marks{}, errors.New(`"marks" has to be a list of capital letters, such as ["H", "I"]`)
	for item := range file.Get("marks").Items() {
		mark, _ := item.Text()
		if len(mark) != 1 || mark[0] < 'A' || mark[0] > 'Z' {
			return nil, slip
		}
		allowed[mark] = true
	}
	if len(allowed) == 0 {
		return nil, slip
	}
	return allowed, nil
}

// format says which cards and sets are Standard.
type format struct {
	card func(card jsonvalue.Value) bool
	set  func(cards []jsonvalue.Value) bool
}

// unknownFormat is for Japanese cards: Japan has its own rotation, and our source does not say what it allows.
func unknownFormat() format {
	return format{func(jsonvalue.Value) bool { return false }, func([]jsonvalue.Value) bool { return false }}
}

// standardFormat works out the rotation, because the source data stopped following it in 2024.
// An older print may be played when the same card has been printed again.
func standardFormat(allowed marks, cards []*card) format {
	marked := func(card jsonvalue.Value) bool { return allowed[textOf(card, "regulationMark")] }
	reprinted := map[string]bool{}
	for _, k := range cards {
		if marked(k.value) {
			reprinted[sameCard(k.value)] = true
		}
	}
	legal := func(card jsonvalue.Value) bool {
		return marked(card) || basicEnergy(card) || reprinted[sameCard(card)]
	}
	return format{legal, func(cards []jsonvalue.Value) bool {
		return slices.ContainsFunc(cards, marked) || len(cards) > 0 && !slices.ContainsFunc(cards, func(card jsonvalue.Value) bool { return !legal(card) })
	}}
}

func basicEnergy(card jsonvalue.Value) bool {
	return textOf(card, "supertype") == "Energy" && hasSubtype(card, "Basic") && !strings.Contains(textOf(card, "name"), "Fairy")
}

func hasSubtype(card jsonvalue.Value, wanted string) bool {
	for subtype := range card.Get("subtypes").Items() {
		if s, _ := subtype.Text(); s == wanted {
			return true
		}
	}
	return false
}

// sameCard is equal for two prints of the same card: the name for Trainers and Energy, the full text for Pokémon.
func sameCard(card jsonvalue.Value) string {
	if textOf(card, "supertype") != "Pokémon" {
		return trainerName(card)
	}
	// In an attack, a missing cost or text is the same as an empty one.
	abilities, attacks := only(card.Get("abilities"), "name", "text"), only(wholeAttacks(card.Get("attacks")), "name", "cost", "damage", "text")
	return string(jsonvalue.List(card.Get("name"), card.Get("hp"), abilities, attacks).Append(nil))
}

// only keeps these fields of every item. Without a list there is nothing to keep.
func only(list jsonvalue.Value, keys ...string) jsonvalue.Value {
	if !list.IsList() {
		return jsonvalue.Value{}
	}
	var items []jsonvalue.Value
	for item := range list.Items() {
		var kept []jsonvalue.Value
		for _, key := range keys {
			kept = append(kept, item.Get(key))
		}
		items = append(items, jsonvalue.List(kept...))
	}
	return jsonvalue.List(items...)
}

var inBrackets = regexp.MustCompile(` \([^)]*\)$`)

// trainerName makes one card of "Boss's Orders (Ghetsis)" and "Boss's Orders": the name in brackets says who is in the picture.
func trainerName(card jsonvalue.Value) string {
	name := textOf(card, "name")
	if hasSubtype(card, "Supporter") {
		return inBrackets.ReplaceAllString(name, "")
	}
	return name
}

// legalities puts "standard" last, and only where it is legal. What the source says about it does not count.
func legalities(set ID, from jsonvalue.Value, standard bool) jsonvalue.Value {
	if homePlay[set] {
		return jsonvalue.Object()
	}
	if !from.Get("standard").Missing() {
		from = from.With("standard", jsonvalue.Value{})
	}
	if standard {
		from = from.With("standard", jsonvalue.Text("Legal"))
	}
	return from
}
