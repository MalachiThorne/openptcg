package jsonvalue

import (
	"strings"
	"testing"
)

func parse(t testing.TB, text string) Value {
	t.Helper()
	v, err := NewReader().Parse("test", []byte(text))
	if err != nil {
		t.Fatal(err)
	}
	return v
}

func check(t *testing.T, got Value, want string) {
	t.Helper()
	if text := string(got.Append(nil)); text != want {
		t.Errorf("got %s, want %s", text, want)
	}
}

func TestMissingNullAndEmptyAreThreeThings(t *testing.T) {
	v := parse(t, `{"null":null,"text":"","list":[],"object":{},"zero":0,"no":false}`)
	for _, test := range []struct {
		key             string
		missing, isNull bool
	}{{"nothing", true, false}, {"null", false, true}, {"text", false, false}, {"list", false, false}, {"object", false, false}, {"zero", false, false}, {"no", false, false}} {
		if got := v.Get(test.key); got.Missing() != test.missing || got.IsNull() != test.isNull {
			t.Errorf("%s: missing %v, null %v", test.key, got.Missing(), got.IsNull())
		}
	}
	if text, ok := v.Get("text").Text(); text != "" || !ok {
		t.Error("an empty text is a text")
	}
	if _, ok := v.Get("nothing").Text(); ok {
		t.Error("a missing value is no text")
	}
	if n, ok := v.Get("zero").Number(); n != 0 || !ok {
		t.Error("0 is a number")
	}
	if no, ok := v.Get("no").Bool(); no || !ok {
		t.Error("false is an answer")
	}
	// Going through something that is no list or object does nothing.
	for range v.Get("text").Items() {
		t.Error("a text has no items")
	}
	for range v.Get("nothing").Members() {
		t.Error("a missing value has no members")
	}
	if v.Len() != 6 || v.Get("list").Len() != 0 || v.Get("text").Len() != 0 || !v.Get("text").Get("x").Missing() {
		t.Error("wrong length, or a text with members")
	}
}

func TestBuilding(t *testing.T) {
	check(t, Object(Member{"b", Number(399.90)}, Member{"a", Text("&<>")}, Member{"gone", Value{}}, Member{"b", List(Null(), Value{}, Bool(true))}), `{"b":[null,null,true],"a":"&<>"}`)
	check(t, List(), `[]`)
	check(t, Object(), `{}`)
	check(t, Value{}, ``)
	zero := 0.0
	check(t, List(Number(-zero), Number(1/zero), Number(zero/zero)), `[0,null,null]`)
	check(t, List(Number(-1/(1/zero))), `[0]`)
	check(t, Object(Member{"a\xff", Text("b\xff")}), `{"a�":"b�"}`)
	// Many members go another way than few.
	var many []Member
	for range 2 {
		for _, letter := range strings.Split("zyxwvutsrqponmlkjihgfedcba21", "") {
			many = append(many, Member{letter, Number(float64(len(many)))})
		}
	}
	got := Object(many...)
	if text := string(got.Append(nil)); got.Len() != 28 || !strings.HasPrefix(text, `{"1":55,"2":54,"z":28,"y":29,`) {
		t.Errorf("got %s", text)
	}
}

func TestNobodyCanChangeAValue(t *testing.T) {
	items, members := []Value{Text("a"), Text("b")}, []Member{{"a", Number(1)}, {"b", Number(2)}}
	// The one that is left out must leave no room behind the others, or two copies would write into the same place.
	l, o := List(items...), Object(append(members, Member{"gone", Value{}})...)
	items[0], members[0] = Text("x"), Member{"x", Null()}
	check(t, l, `["a","b"]`)
	check(t, o, `{"a":1,"b":2}`)

	first, second := o.With("c", Text("new")), o.With("d", Text("other"))
	check(t, first, `{"a":1,"b":2,"c":"new"}`)
	check(t, second, `{"a":1,"b":2,"d":"other"}`)
	check(t, o.With("a", l), `{"a":["a","b"],"b":2}`)
	check(t, o.With("a", Value{}), `{"b":2}`)
	check(t, Value{}.With("a", Null()), `{"a":null}`)
	check(t, o, `{"a":1,"b":2}`)
}

func TestEqualPiecesAreStoredOnce(t *testing.T) {
	r := NewReader()
	read := func(text string) Value {
		t.Helper()
		v, err := r.Parse("test", []byte(text))
		if err != nil {
			t.Fatal(err)
		}
		return v
	}
	first := read(`{"name":"Abra","set":{"id":"sv1","legalities":["a",{"b":1}]},"other":[]}`)
	second := read(` { "name" : "\u0041bra", "set": {"id":"sv1", "legalities": [ "a", {"b":1.0} ] }, "more": {} }`)
	for _, key := range []string{"name", "set"} {
		if !same(first.Get(key), second.Get(key)) {
			t.Errorf("%s is stored twice", key)
		}
	}
	if len(r.objects) != 5 || len(r.lists) != 2 {
		t.Errorf("%d objects and %d lists, want 5 and 2", len(r.objects), len(r.lists))
	}
	if len(r.texts) != 10 {
		t.Errorf("%d texts, want 10", len(r.texts))
	}
	// Another order, null, an empty text and the text "1" are other things.
	for _, pair := range [][2]string{{`{"a":1,"b":2}`, `{"b":2,"a":1}`}, {`[null]`, `[""]`}, {`[1]`, `["1"]`}, {`[[]]`, `[{}]`}, {`{"a":null}`, `{}`}, {`["ab","c"]`, `["a","bc"]`}} {
		if same(read(pair[0]), read(pair[1])) {
			t.Errorf("%s and %s are taken for the same", pair[0], pair[1])
		}
	}
}

func TestABrokenFileIsNamedWithThePlace(t *testing.T) {
	for text, want := range map[string]string{
		"":                       "sv1.json: the file is empty",
		"{":                      "sv1.json, line 1, letter 2: unexpected EOF",
		"[1,]":                   "sv1.json, line 1, letter 3: invalid character ',' at start of value",
		"{\n \"é\": {\"é\" x}}":  "sv1.json, line 2, letter 12 (in /é/é): invalid character 'x' after object name (expecting ':')",
		"{\"a\":1}\n\n \"b\"":    "sv1.json, line 3, letter 2: there is more after the end",
		"{\"a\":1}}":             "sv1.json, line 1, letter 8: there is more after the end",
		"\uFEFF{}":               "sv1.json, line 1, letter 1: invalid character '\\ufeff' at start of value",
		strings.Repeat("[", 1e5): "sv1.json, line 1, letter 10001",
	} {
		v, err := NewReader().Parse("sv1.json", []byte(text))
		if err == nil || !strings.HasPrefix(err.Error(), want) || !v.Missing() {
			t.Errorf("%.40q: got %.200v, want %s", text, err, want)
		}
	}
}
