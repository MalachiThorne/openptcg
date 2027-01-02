package cards

import (
	"strings"
	"testing"

	"github.com/malachithorne/openptcg"
	"github.com/malachithorne/openptcg/internal/config"
	"github.com/malachithorne/openptcg/internal/jsonvalue"
)

func standard(t *testing.T, value jsonvalue.Value) bool {
	t.Helper()
	legal := value.Get("legalities").Get("standard")
	if s, _ := legal.Text(); s != "Legal" && !legal.Missing() {
		t.Errorf("%s: standard is %s", idOf(value), legal.Append(nil))
	}
	return !legal.Missing()
}

// The cases of test/data.test.ts, with the real cards. They change with the next rotation.
func TestStandardFollowsThe2026Rotation(t *testing.T) {
	t.Parallel()
	c := english(t, openptcg.Files(), config.OriginalImages)
	for id, want := range map[ID]struct {
		legal bool
		why   string
	}{
		"sv3-125":  {false, "mark G has left"},
		"sv8-1":    {true, "mark H"},
		"me55-1":   {true, "mark J, never marked in the source data"},
		"me3-1":    {true, "mark I or J"},
		"base1-98": {true, "basic Fire Energy from 1999"},
		"xy1-140":  {false, "Fairy Energy"},
		"sv2-172":  {true, "Boss's Orders (Ghetsis), printed again as me1-114"},
		"sv2-248":  {true, "Boss's Orders (Ghetsis), printed again as me1-114"},
		"sv2-265":  {true, "Boss's Orders (Ghetsis), printed again as me1-114"},
		"mep-51":   {true, "a small mark counts"},
		"sv1-189":  {false, "Professor's Research has no newer print"},
		"clb-19":   {false, "the Classic decks are for play at home"},
		"clc-19":   {false, "the Classic decks are for play at home"},
		"clv-19":   {false, "the Classic decks are for play at home"},
	} {
		if got := standard(t, cardOf(t, c, id)); got != want.legal {
			t.Errorf("%s: Standard is %t, but %s", id, got, want.why)
		}
	}
	for id, want := range map[ID]bool{"sv3": false, "me55": true} {
		at, ok := c.SetAt(id)
		if got := standard(t, c.Sets().At(at)); !ok || got != want {
			t.Errorf("set %s: Standard is %t", id, got)
		}
	}
	for _, card := range c.Cards().All() {
		standard(t, card)
	}
	for _, card := range japanese(t).Cards().All() {
		if standard(t, card) {
			t.Fatalf("%s is Japanese, and nobody knows its rotation", idOf(card))
		}
	}
}

func TestWhatIsStandard(t *testing.T) {
	const pokemon = `"supertype":"Pokémon","hp":"10","abilities":[{"name":"A","text":"T","type":"Ability"}],"attacks":[{"name":"B","cost":["Fire"],"damage":"10","text":"U"}]`
	with := func(old, new string) string { return strings.Replace(pokemon, old, new, 1) }
	const supporter = `"supertype":"Trainer","subtypes":["Supporter"]`
	for what, test := range map[string]struct {
		name, fields, newName, newFields string // the card, and one that has an allowed mark
		want                             bool
	}{
		"its own mark":                        {"N", pokemon + `,"regulationMark":"H"`, "Other", pokemon, true},
		"an old mark":                         {"N", pokemon + `,"regulationMark":"G"`, "Other", pokemon, false},
		"printed again":                       {"N", pokemon, "N", pokemon, true},
		"another name":                        {"N", pokemon, "M", pokemon, false},
		"another HP":                          {"N", with(`"hp":"10"`, `"hp":"20"`), "N", pokemon, false},
		"another ability":                     {"N", with(`"name":"A"`, `"name":"C"`), "N", pokemon, false},
		"another text of the ability":         {"N", with(`"text":"T"`, `"text":"V"`), "N", pokemon, false},
		"another kind of ability":             {"N", with(`"Ability"`, `"Poké-Body"`), "N", pokemon, true},
		"another attack":                      {"N", with(`"name":"B"`, `"name":"C"`), "N", pokemon, false},
		"another cost":                        {"N", with(`["Fire"]`, `["Water"]`), "N", pokemon, false},
		"another damage":                      {"N", with(`"damage":"10"`, `"damage":"20"`), "N", pokemon, false},
		"another text of the attack":          {"N", with(`"text":"U"`, `"text":"V"`), "N", pokemon, false},
		"an empty text that is missing":       {"N", with(`,"text":"U"`, ""), "N", with(`"text":"U"`, `"text":""`), true},
		"an empty list and none at all":       {"N", with(`[{"name":"A","text":"T","type":"Ability"}]`, "[]"), "N", with(`"abilities":[{"name":"A","text":"T","type":"Ability"}],`, ""), false},
		"a Trainer with another text":         {"N", `"supertype":"Trainer","rules":["a"]`, "N", `"supertype":"Trainer","rules":["b"]`, true},
		"a Supporter with another picture":    {"Boss's Orders (Ghetsis)", supporter, "Boss's Orders (Giovanni)", supporter, true},
		"a Supporter printed without a name":  {"Boss's Orders (Ghetsis)", supporter, "Boss's Orders", supporter, true},
		"only the last brackets":              {"A (b) (c)", supporter, "A (b) (d)", supporter, true},
		"brackets in the middle":              {"A (b) c", supporter, "A c", supporter, false},
		"an Item with something in brackets":  {"A (b)", `"supertype":"Trainer","subtypes":["Item"]`, "A", `"supertype":"Trainer","subtypes":["Item"]`, false},
		"a basic Energy":                      {"Fire Energy", `"supertype":"Energy","subtypes":["Basic"]`, "Other", pokemon, true},
		"Fairy Energy":                        {"Fairy Energy", `"supertype":"Energy","subtypes":["Basic"]`, "Other", pokemon, false},
		"a special Energy":                    {"Double Energy", `"supertype":"Energy","subtypes":["Special"]`, "Other", pokemon, false},
		"a basic Pokémon":                     {"N", `"supertype":"Pokémon","subtypes":["Basic"]`, "Other", pokemon, false},
		"what the source says does not count": {"N", pokemon + `,"legalities":{"standard":"Legal","unlimited":"Legal"}`, "Other", pokemon, false},
	} {
		// The new print is in a set for play at home. It is a print like any other, and may not be played itself.
		base := file(setA+`,{"id":"mfb","name":"M","total":1,"legalities":{"unlimited":"Legal"},"releaseDate":"2025/01/01"}`,
			`"a":[{"id":"a-1","number":"1","name":"`+test.name+`",`+test.fields+`}],"mfb":[{"id":"mfb-1","number":"1","regulationMark":"H","name":"`+test.newName+`",`+test.newFields+`}]`)
		c := loaded(t, base, nil, config.OriginalImages)
		want := `{"unlimited":"Legal"}`
		if test.want {
			want = `{"unlimited":"Legal","standard":"Legal"}`
		}
		check(t, what+": legalities", cardOf(t, c, "a-1").Get("legalities"), want)
		check(t, what+": legalities of a set with this card", c.Sets().At(0).Get("legalities"), want)
		check(t, what+": legalities at home", cardOf(t, c, "mfb-1").Get("legalities"), "{}")
	}
}

// A set is Standard as soon as one card has a mark, and also when every card may be played for another reason.
func TestStandardSets(t *testing.T) {
	const old, marked, energy = `"name":"Old","supertype":"Trainer"`, `"name":"New","supertype":"Trainer","regulationMark":"H"`, `"name":"Fire Energy","supertype":"Energy","subtypes":["Basic"]`
	for what, test := range map[string]struct {
		cards []string
		want  bool
	}{
		"no card":                     {nil, false},
		"one mark among old cards":    {[]string{old, marked}, true},
		"only basic Energy":           {[]string{energy, energy}, true},
		"basic Energy and an old one": {[]string{energy, old}, false},
	} {
		var all []string
		for i, fields := range test.cards {
			n := string(rune('1' + i))
			all = append(all, `{"id":"a-`+n+`","number":"`+n+`",`+fields+`}`)
		}
		c := loaded(t, file(setA, `"a":[`+strings.Join(all, ",")+`]`), nil, config.OriginalImages)
		if got := standard(t, c.Sets().At(0)); got != test.want {
			t.Errorf("a set with %s: Standard is %t", what, got)
		}
	}
}

func TestEveryLetterCanBeAMark(t *testing.T) {
	base := file(setA, `"a":[{"id":"a-1","number":"1","name":"N","supertype":"Trainer","regulationMark":"A"},{"id":"a-2","number":"2","name":"M","supertype":"Trainer","regulationMark":"Z"},{"id":"a-3","number":"3","name":"O","supertype":"Trainer","regulationMark":"H"}]`)
	c := loaded(t, base, map[string]string{"rules/standard.json": `{"about":"","marks":["A","Z"]}`}, config.OriginalImages)
	for id, want := range map[ID]bool{"a-1": true, "a-2": true, "a-3": false} {
		if got := standard(t, cardOf(t, c, id)); got != want {
			t.Errorf("%s: Standard is %t", id, got)
		}
	}
}
