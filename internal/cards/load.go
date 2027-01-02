// Package cards puts cards, sets and corrections together.
//
// Files are checked here, once. Every card and set that comes out has the fields that the rest of the program relies on, and nobody asks again.
package cards

import (
	"cmp"
	"errors"
	"fmt"
	"io/fs"
	"iter"
	"maps"
	"os"
	"path/filepath"
	"slices"
	"strings"

	"github.com/malachithorne/openptcg/internal/config"
	"github.com/malachithorne/openptcg/internal/jsonvalue"
	"github.com/malachithorne/openptcg/internal/text"
)

type (
	ID string
	// The two shops count their products separately, so a number of one must not reach the other.
	TCGplayerProduct  int
	CardmarketProduct int
)

// Link says where a card is sold. 0 is no product.
type Link struct {
	TCGplayer  TCGplayerProduct
	Cardmarket CardmarketProduct
	// Reverse says that the card was also printed as a reverse holo.
	Reverse bool
}

// List is a list that nobody can change.
type List struct{ values []jsonvalue.Value }

func (l List) Len() int                             { return len(l.values) }
func (l List) At(i int) jsonvalue.Value             { return l.values[i] }
func (l List) All() iter.Seq2[int, jsonvalue.Value] { return slices.All(l.values) }

// Catalog is all cards and sets of one language. Nothing in it changes after loading, so any number of requests may read it at once.
type Catalog struct {
	cards, sets   []jsonvalue.Value
	cardAt, setAt map[ID]int
	links         map[ID]Link
}

// Cards are in the usual order of a search: by the digits in the number, then by release date.
func (c *Catalog) Cards() List { return List{c.cards} }

// Sets are in the order of their release.
func (c *Catalog) Sets() List { return List{c.sets} }

// CardAt is the place of a card in Cards.
func (c *Catalog) CardAt(id ID) (place int, ok bool) {
	place, ok = c.cardAt[id]
	return place, ok
}

// SetAt is the place of a set in Sets.
func (c *Catalog) SetAt(id ID) (place int, ok bool) {
	place, ok = c.setAt[id]
	return place, ok
}

// Link is empty for a card that no shop sells.
func (c *Catalog) Link(id ID) Link { return c.links[id] }

// Links has no order.
func (c *Catalog) Links() iter.Seq2[ID, Link] { return maps.All(c.links) }

// WithCards returns a catalog with these cards in the places of the old ones, for example with prices on them.
func (c *Catalog) WithCards(cards []jsonvalue.Value) *Catalog {
	if len(cards) != len(c.cards) {
		panic(fmt.Sprintf("cards: %d cards for the places of %d", len(cards), len(c.cards)))
	}
	for place, card := range cards {
		if at, ok := c.cardAt[idOf(card)]; !ok || at != place {
			panic(fmt.Sprintf("cards: %q is not the card at place %d", idOf(card), place))
		}
	}
	other := *c
	other.cards = slices.Clone(cards)
	return &other
}

// LoadEnglish reads the source cards from dataDir and everything else from the repository. Of two files that have the same card, the later one wins.
func LoadEnglish(repository fs.FS, dataDir string, images config.Images) (*Catalog, error) {
	l := newLoader(repository)
	base := filepath.Join(dataDir, "base.json")
	content, err := os.ReadFile(base)
	if errors.Is(err, fs.ErrNotExist) {
		return nil, fmt.Errorf("no card data yet, run \"npm run data\" first: %w", err)
	}
	if err != nil {
		return nil, fmt.Errorf("reading the source cards: %w", err)
	}
	if err := l.addText(base, content, l.addCards); err != nil {
		return nil, err
	}
	// Before the folders, because a link that stands beside a card in one of them wins.
	if err := l.addFile("mapping/links.json", l.addLinks); err != nil {
		return nil, err
	}
	for _, folder := range []string{"imported", "extra"} {
		if err := l.addFolder(folder, l.addCardsAndLinks); err != nil {
			return nil, err
		}
	}
	// What programs found out comes first, so a correction made by hand wins.
	for _, name := range []string{"mapping/facts.json", "mapping/pictures.json"} {
		if err := l.addFile(name, l.correct); err != nil {
			return nil, err
		}
	}
	if err := l.addFolder("corrections", l.correct); err != nil {
		return nil, err
	}
	return l.catalog(images)
}

// LoadJapanese reads the Japanese cards. They are a catalog of their own, so that no English answer can contain one.
func LoadJapanese(repository fs.FS) (*Catalog, error) {
	l := newLoader(repository)
	if err := l.addFolder("imported/ja", l.addCards); err != nil {
		return nil, err
	}
	return l.catalog(config.OriginalImages)
}

type (
	// loader collects what the files say, until catalog puts it together.
	loader struct {
		repository fs.FS
		reader     *jsonvalue.Reader
		// file is the name of the one that is being read.
		file string
		// sets are in the order in which files described them. setByID also has those that are only known by their cards so far.
		sets     []*set
		setByID  map[ID]*set
		cards    []*card
		cardByID map[ID]*card
		links    map[ID]Link
		// pictures says under which name TCGdex has the picture of a card.
		pictures map[ID]string
	}
	// A set can be known by its cards before a file describes it. Until then its value is missing.
	set struct {
		id ID
		// file is the first one that named it.
		file  string
		value jsonvalue.Value
		// cards counts them.
		cards int
		// place is known once the sets are sorted.
		place int
	}
	card struct {
		id    ID
		value jsonvalue.Value
		set   *set
		// pictured says that somebody chose its picture, usually because TCGdex has none.
		pictured bool
		// digits is worked out once, because sorting compares each card many times.
		digits float64
	}
)

func newLoader(repository fs.FS) *loader {
	return &loader{repository: repository, reader: jsonvalue.NewReader(), setByID: map[ID]*set{}, cardByID: map[ID]*card{}, links: map[ID]Link{}, pictures: map[ID]string{}}
}

// addText gives a file to add, and puts its name in front of whatever is wrong with it.
func (l *loader) addText(name string, content []byte, add func(jsonvalue.Value) error) error {
	l.file = name
	// This error has the name already, and the line.
	file, err := l.reader.Parse(name, content)
	if err != nil {
		return err
	}
	if !isObject(file) {
		return fmt.Errorf("%s: not an object, which begins with {", name)
	}
	if err := add(file); err != nil {
		return fmt.Errorf("%s: %w", name, err)
	}
	return nil
}

func (l *loader) addFile(name string, add func(jsonvalue.Value) error) error {
	content, err := fs.ReadFile(l.repository, name)
	if err != nil {
		return fmt.Errorf("reading the card files: %w", err)
	}
	return l.addText(name, content, add)
}

// addFolder takes every JSON file of a folder, in the order of their names. A folder that is not there is empty.
func (l *loader) addFolder(folder string, add func(jsonvalue.Value) error) error {
	entries, err := fs.ReadDir(l.repository, folder)
	if err != nil && !errors.Is(err, fs.ErrNotExist) {
		return fmt.Errorf("reading the card files: %w", err)
	}
	for _, entry := range entries {
		if !strings.HasSuffix(entry.Name(), ".json") {
			continue
		}
		if err := l.addFile(folder+"/"+entry.Name(), add); err != nil {
			return err
		}
	}
	return nil
}

// set finds a set, or makes one that no file has described yet.
func (l *loader) set(id ID) *set {
	s, ok := l.setByID[id]
	if !ok {
		s = &set{id: id, file: l.file}
		l.setByID[id] = s
	}
	return s
}

// addCards takes a file with sets and their cards. What it says about a set or a card replaces everything that was known of it.
func (l *loader) addCards(file jsonvalue.Value) error {
	if !isList(file.Get("sets")) || !isObject(file.Get("cards")) {
		return errors.New(`it needs a list "sets" and an object "cards"`)
	}
	for value := range file.Get("sets").Items() {
		if err := checkSet(value); err != nil {
			return err
		}
		if printed := value.Get("printedTotal"); printed.Missing() || printed.IsNull() {
			value = value.With("printedTotal", value.Get("total"))
		}
		described := l.set(idOf(value))
		if described.value.Missing() {
			l.sets = append(l.sets, described)
		}
		described.value = value
	}
	for setID, cards := range file.Get("cards").Members() {
		if !isList(cards) {
			return fmt.Errorf("the cards of set %q are not a list", setID)
		}
		for value := range cards.Items() {
			if err := checkCard(value); err != nil {
				return err
			}
			id, in := idOf(value), l.set(ID(setID))
			known, ok := l.cardByID[id]
			switch {
			case !ok:
				known = &card{id: id, set: in}
				l.cardByID[id], l.cards = known, append(l.cards, known)
				in.cards++
			case known.set != in:
				return fmt.Errorf("card %q is in set %q and in set %q, and could be found in only one of them", id, known.set.id, in.id)
			}
			known.value = value
		}
	}
	return nil
}

// addCardsAndLinks is for our own files. Nobody else can say what a card of ours is at the shops.
func (l *loader) addCardsAndLinks(file jsonvalue.Value) error {
	if err := l.addCards(file); err != nil {
		return err
	}
	links := file.Get("links")
	if !links.Missing() && !isObject(links) {
		return errors.New(`"links" has to be an object`)
	}
	return l.addLinks(links)
}

// addLinks takes only what the file names, and leaves the other shop as it was.
func (l *loader) addLinks(links jsonvalue.Value) error {
	for id, value := range links.Members() {
		if !isObject(value) {
			return fmt.Errorf("the link of card %q is not an object", id)
		}
		if err := l.link(ID(id), value, "tp", "cm"); err != nil {
			return err
		}
		if reverse := value.Get("reverse"); !reverse.Missing() {
			n, _ := reverse.Number()
			link := l.links[ID(id)]
			link.Reverse = n == 1
			l.links[ID(id)] = link
		}
		if picture := value.Get("img"); !picture.Missing() {
			name, _ := picture.Text()
			l.pictures[ID(id)] = name
		}
	}
	return nil
}

// link takes the numbers of both shops, which have other names in a correction than in a list of links.
func (l *loader) link(id ID, from jsonvalue.Value, tcgplayer, cardmarket string) error {
	link := l.links[id]
	tp, err := product(from.Get(tcgplayer), int(link.TCGplayer))
	if err != nil {
		return fmt.Errorf("card %q: %q %w", id, tcgplayer, err)
	}
	cm, err := product(from.Get(cardmarket), int(link.Cardmarket))
	if err != nil {
		return fmt.Errorf("card %q: %q %w", id, cardmarket, err)
	}
	link.TCGplayer, link.Cardmarket = TCGplayerProduct(tp), CardmarketProduct(cm)
	l.links[id] = link
	return nil
}

// product reads the number of a product. null takes the link away.
func product(value jsonvalue.Value, before int) (int, error) {
	if value.Missing() {
		return before, nil
	}
	if value.IsNull() {
		return 0, nil
	}
	n, _ := value.Number()
	if n < 1 || n > 1<<31-1 || n != float64(int(n)) {
		return 0, errors.New("has to be the number of a product")
	}
	return int(n), nil
}

// correct changes only the fields that a file names. null removes one.
func (l *loader) correct(file jsonvalue.Value) error {
	for id, correction := range file.Members() {
		known, ok := l.cardByID[ID(id)]
		// The files that programs write may still name a card that is gone. test/corrections.test.ts finds a wrong ID in those made by hand.
		if !ok || correction.IsNull() {
			continue
		}
		if !isObject(correction) {
			return fmt.Errorf("the correction of card %q is not an object", id)
		}
		if err := l.link(known.id, correction, "tcgplayerProduct", "cardmarketProduct"); err != nil {
			return err
		}
		var members []jsonvalue.Member
		for _, from := range []jsonvalue.Value{known.value, correction} {
			for key, value := range from.Members() {
				if value.IsNull() {
					value = jsonvalue.Value{}
				}
				members = append(members, jsonvalue.Member{Key: key, Value: value})
			}
		}
		value := jsonvalue.Object(members...)
		if err := checkCard(value); err != nil {
			return fmt.Errorf("after the correction of card %q: %w", id, err)
		}
		if idOf(value) != known.id {
			return fmt.Errorf("card %q cannot get another ID", id)
		}
		known.value = value
		if images := correction.Get("images"); !images.Missing() && !images.IsNull() {
			known.pictured = true
		}
	}
	return nil
}

// order has every field of a card, in the order in which the original API sends them. A field that is missing here never reaches an app.
var order = [...]string{"id", "name", "supertype", "subtypes", "level", "hp", "types", "evolvesFrom", "evolvesTo", "rules", "ancientTrait", "abilities", "attacks", "weaknesses", "resistances", "retreatCost", "convertedRetreatCost", "set", "number", "artist", "rarity", "flavorText", "nationalPokedexNumbers", "legalities", "regulationMark", "images"}

// homePlay has the sets with their own card backs, sold for play at home. Their cards may not be used in tournaments, even when the same card is legal from another set.
var homePlay = map[ID]bool{"clv": true, "clc": true, "clb": true, "mfb": true}

// catalog puts everything together. Nothing of the loader is used afterwards.
func (l *loader) catalog(images config.Images) (*Catalog, error) {
	for _, k := range l.cards {
		if k.set.value.Missing() {
			return nil, fmt.Errorf("%s: there are cards of set %q, but no file describes this set", k.set.file, k.set.id)
		}
	}
	for _, s := range l.sets {
		// Apps page through a set until they reach its total, so it can never be less than the cards there are.
		if total, _ := s.value.Get("total").Number(); total < float64(s.cards) {
			s.value = s.value.With("total", jsonvalue.Number(float64(s.cards)))
		}
		s.value = s.value.With("legalities", legalities(s, s.value.Get("legalities")))
	}
	sorted(l.sets, func(s *set) string { return textOf(s.value, "releaseDate") }, nil)
	c := &Catalog{cardAt: make(map[ID]int, len(l.cards)), setAt: make(map[ID]int, len(l.sets)), links: l.links}
	for place, s := range l.sets {
		c.sets, c.setAt[s.id], s.place = append(c.sets, s.value), place, place
	}
	for _, k := range l.cards {
		k.digits = digits(textOf(k.value, "number"))
	}
	sorted(l.cards, func(k *card) string { return textOf(k.value, "number") }, func(a, b *card) int {
		return cmp.Or(cmp.Compare(a.digits, b.digits), cmp.Compare(a.set.place, b.set.place))
	})
	c.cards = make([]jsonvalue.Value, len(l.cards))
	for place, k := range l.cards {
		c.cards[place], c.cardAt[k.id] = l.finished(k, images), place
	}
	return c, nil
}

// sorted sorts by first, then by a text as people expect it: "9" before "10". What is equal stays in the order of the files.
func sorted[T any](list []T, by func(T) string, first func(a, b T) int) {
	folded := make([]text.Folded, len(list))
	for i, item := range list {
		folded[i] = text.Fold(by(item))
	}
	type keyed struct {
		item T
		key  text.Key
	}
	pairs := make([]keyed, len(list))
	for i, key := range text.Keys(folded) {
		pairs[i] = keyed{list[i], key}
	}
	slices.SortStableFunc(pairs, func(a, b keyed) int {
		if first != nil {
			if c := first(a.item, b.item); c != 0 {
				return c
			}
		}
		return cmp.Compare(a.key, b.key)
	})
	for i, pair := range pairs {
		list[i] = pair.item
	}
}

// digits is 4 for "TG04", "4" and "H4", so these stand together as they did in the original API. A number without digits comes last.
func digits(number string) float64 {
	from := strings.IndexFunc(number, isDigit)
	if from < 0 {
		return 1<<53 - 1
	}
	number = number[from:]
	if to := strings.IndexFunc(number, func(c rune) bool { return !isDigit(c) }); to >= 0 {
		number = number[:to]
	}
	return text.JSNumber(number)
}
func isDigit(c rune) bool { return '0' <= c && c <= '9' }

// finished is a card as an app gets it, apart from prices.
func (l *loader) finished(k *card, images config.Images) jsonvalue.Value {
	members := make([]jsonvalue.Member, 0, len(order))
	for _, key := range order {
		value := k.value.Get(key)
		switch key {
		case "set":
			value = k.set.value
		case "attacks":
			value = wholeAttacks(value)
		case "legalities":
			if value.Missing() || value.IsNull() {
				value = k.set.value.Get(key)
			}
			value = legalities(k.set, value)
		case "images":
			if picture := l.pictures[k.id]; picture != "" && images == config.TCGdexImages && !k.pictured {
				at := "https://assets.tcgdex.net/en/" + picture
				value = jsonvalue.Object(jsonvalue.Member{Key: "small", Value: jsonvalue.Text(at + "/low.png")}, jsonvalue.Member{Key: "large", Value: jsonvalue.Text(at + "/high.png")})
			}
		}
		members = append(members, jsonvalue.Member{Key: key, Value: value})
	}
	return jsonvalue.Object(members...)
}

// wholeAttacks adds what a few recent source cards leave out, because the official SDKs fail without it.
func wholeAttacks(attacks jsonvalue.Value) jsonvalue.Value {
	if !isList(attacks) {
		return jsonvalue.Value{}
	}
	whole, changed := make([]jsonvalue.Value, 0, attacks.Len()), false
	for attack := range attacks.Items() {
		for _, field := range [...]jsonvalue.Member{{Key: "cost", Value: jsonvalue.List()}, {Key: "damage", Value: jsonvalue.Text("")}, {Key: "text", Value: jsonvalue.Text("")}} {
			if has := attack.Get(field.Key); has.Missing() || has.IsNull() {
				attack, changed = attack.With(field.Key, field.Value), true
			}
		}
		whole = append(whole, attack)
	}
	// Most are complete, and then all cards with the same attacks go on sharing them.
	if !changed {
		return attacks
	}
	return jsonvalue.List(whole...)
}

// legalities leaves out "standard", because the source stopped following the rotation in 2024.
func legalities(s *set, from jsonvalue.Value) jsonvalue.Value {
	if homePlay[s.id] {
		return jsonvalue.Object()
	}
	if from.Get("standard").Missing() {
		return from
	}
	return from.With("standard", jsonvalue.Value{})
}

// The checks of what comes from files.

func checkCard(card jsonvalue.Value) error {
	if err := checkTexts("card", card, "id", "name", "supertype", "number"); err != nil {
		return err
	}
	if legalities := card.Get("legalities"); !legalities.Missing() && !legalities.IsNull() && !isObject(legalities) {
		return fmt.Errorf("card %q: \"legalities\" has to be an object", idOf(card))
	}
	attacks := card.Get("attacks")
	if !attacks.Missing() && !attacks.IsNull() && !isList(attacks) {
		return fmt.Errorf("card %q: \"attacks\" has to be a list", idOf(card))
	}
	for attack := range attacks.Items() {
		if !isObject(attack) {
			return fmt.Errorf("card %q: every attack has to be an object", idOf(card))
		}
	}
	return nil
}

func checkSet(set jsonvalue.Value) error {
	if err := checkTexts("set", set, "id", "name", "releaseDate"); err != nil {
		return err
	}
	if _, ok := set.Get("total").Number(); !ok {
		return fmt.Errorf("set %q: \"total\" has to be a number", idOf(set))
	}
	if !isObject(set.Get("legalities")) {
		return fmt.Errorf("set %q: \"legalities\" has to be an object", idOf(set))
	}
	return nil
}

func checkTexts(what string, value jsonvalue.Value, keys ...string) error {
	for _, key := range keys {
		if textOf(value, key) == "" {
			return fmt.Errorf("%s %q: %q has to be a text, and not empty", what, idOf(value), key)
		}
	}
	return nil
}

func isObject(value jsonvalue.Value) bool {
	for range value.Members() {
		return true
	}
	return isEmpty(value, "{}")
}
func isList(value jsonvalue.Value) bool {
	for range value.Items() {
		return true
	}
	return isEmpty(value, "[]")
}

// isEmpty looks at how a value is written, because nothing else tells an empty list from an empty object.
func isEmpty(value jsonvalue.Value, written string) bool {
	return value.Len() == 0 && string(value.Append(nil)) == written
}

// idOf is empty for something without an ID.
func idOf(value jsonvalue.Value) ID { return ID(textOf(value, "id")) }

// textOf is empty for a field that is missing or no text.
func textOf(value jsonvalue.Value, key string) string {
	s, _ := value.Get(key).Text()
	return s
}
