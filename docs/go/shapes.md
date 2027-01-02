# What the Go packages ask of each other

Types and signatures, settled before the first line of product code. They compile: [`experiments/shapes/`](experiments/shapes/) has one short file for each package, and every function in it does nothing. In the repository this page is `docs/go/shapes.md`.

**The rule:** whoever finds that a signature between two packages has to change, changes this page in the same pull request, and names the packages that use it. What is inside a package is free.

## Who may use whom

| Package | Uses |
|---|---|
| `config` | `text` |
| `jsonvalue`, `text`, `limit`, `history`, `metrics`, `answers`, `carddata` | none of ours |
| `cards` | `config`, `jsonvalue`, `text` |
| `prices` | `cards`, `jsonvalue`, and `text` for dates |
| `search` | `cards`, `jsonvalue`, `text` |
| `api` | `search`, `jsonvalue`, `cards`, `history`, `answers` |
| `server` | `api`, `answers`, `limit`, `metrics` |
| `cmd/openptcg` | all of the above. The only place that starts things and joins them |
| `cardtools/tcgdex`, `cardtools/folder`, `cardtools/rules` | `jsonvalue` at most |
| `cardtools/shops`, `convert`, `tcgplayer`, `match`, `check` | each other in this order, `cards`, `text`, `jsonvalue` |
| `cmd/cardtools` | the card tools and what they use. Never `server`, `api`, `answers` or `limit` |

Go refuses circles by itself. `net/http`'s requests and connections stay in `server`. `api` gets a question and returns an answer, so its tests need no network.

## The types that decide the rest

| Type | Meaning | What it makes impossible |
|---|---|---|
| `jsonvalue.Value` | One piece of JSON that never changes | A request that changes a card. Mixing up missing, null and empty |
| `text.Folded` | Text without accents and capitals. Only `Fold` makes it | Comparing folded with raw text |
| `cards.TCGplayerProduct`, `cards.CardmarketProduct` | Product numbers, one type for each shop | Giving one shop's number to the other |
| `cards.Catalog` | All cards and sets of one language, never changed after loading | Half-finished data |
| `search.Query` | A search that was read. Only `Parse` makes one | Running a search that was not checked |
| `search.Page` | The number and size of a page. Only `ReadPage` makes one | A page 0, or one with more than 250 cards |
| `limit.Visitor` | One IPv4 address or one IPv6 network. Only `VisitorOf` makes it | Trusting the first `X-Forwarded-For`, or counting one home many times |
| `answers.Answer` | Status, headers and content, complete before the first byte leaves | Half an answer with status 200 |
| `tcgdex.Source` | One file of TCGdex, read and checked. Only `Parse` makes one | Using text of others that was not checked, or running it |
| `server.Snapshot` | Cards **and** the finished answers made from them | An answer with old prices that outlives them |

`text.Keys` makes the keys of a whole list, five times as fast as `Key` for each text. It is for `cards` and `search`, which sort thousands.

`Members` and `Items` of a `jsonvalue.Value` are for `range` and do not hand out a slice: whoever writes into a slice changes every card that shares it. `Parse` takes the name of the file, so that no error is without one. Both concern `cards`, `prices`, `search`, `api` and the card tools.

The parts of a `cards.Catalog` come from functions and not from fields, for the same reason: `Cards()` and `Sets()` give a list that can only be read, `CardAt` and `SetAt` the place of an ID in it, and `Link` and `Links` what the shops call a card. This concerns `prices`, `search`, `api` and the card tools. `prices.Refresher` therefore gets the links as something to `range` over. `LoadEnglish` and `LoadJapanese` get `openptcg.Files()`, the folders that `data.go` puts into the program, or a folder on disk for the card tools.

`search.NewLists` and `search.Find` take a `cards.List` and not a catalog, because people search sets as well as cards. So there are four word lists: cards and sets, in English and in Japanese. This concerns `api`, which keeps the two of a language together in `api.Lists`, and `cmd/openptcg`, which makes them once at the start.

`search.ReadPage` and `search.ReadChosen` read `page`, `pageSize` and `select` once, and what they give is used for every card on a page. So no card is cut with a page size that nobody checked, and the text of `select` is not read 250 times. This concerns `api`.

`text.Folded.IsPartOf` looks for a folded text in a raw one without making the folded whole, and `jsonvalue.Value.IsList` knows an empty list. Both are for the filters of `/v1` in `api`.

`search.Sort` takes a context, as `Find` does, so the time for a search covers its sorting, too. This concerns `api`.

`api.New` takes `api.Parts`: the version, a clock and the log, and later the past prices. `api.NewLists` makes the word lists of one language together with the content of `/v2/types` and the like. `api.Cards` has the days of the prices, which whoever brings new prices fills in, because `/health` is asked all the time and looking through all cards takes 5 ms. `chi` is in `api` and only finds the route for a path that our own reader has read. Nobody gets a connection from it. This concerns `cmd/openptcg` and `server`.

`server` takes what makes the answers as the small interface `Answerer`, so that its tests can bring an answer that panics or takes long. It gives each search its time, `Parts.MaxSearch`, and a context that does not end when the visitor leaves.

`server.NewLive` and `Live.Publish` take `api.Cards`, and the first also the room for answers in bytes. `Live` makes the snapshot itself, so nobody can publish new cards together with answers made from the old ones. This concerns `cmd/openptcg`, and `prices.Refresher`, which brings new cards. `answers.Store.GetOrMake` also hears from the function that makes the answer whether it may be kept. Only the server knows that, once it has read the address.

Between the network and `net/http` stands a layer of `server`, `conn.go`. It looks at the head of each request first, and refuses whatever two programs could read differently. It hides a lone `%` in an address, which `net/http` would refuse, and the handler gets the address back with `seenAddress`. It replaces the plain texts that `net/http` writes by itself. And it has the one way of ending a connection, `conn.end`, which lets the last answer arrive. All of this rests on the form of those texts, so `conn_test.go` fails when a newer Go writes one at another place.

## Two designs, and the choice

**Design 1: carry today's over.** One store, prices written onto its cards. Finished answers in a second place, with a version number that says which are out of date. Word lists in a third, global place. Each needs a lock in Go, and the order of "new prices", "clear answers" and "begin an answer" has to be right everywhere.

**Design 2: one pointer.** Cards, prices and finished answers belong to one snapshot. New prices make a new one, and one pointer moves. Requests that began with the old one finish with it. Then it is garbage.

**Chosen: design 2.** Each thing has one owner. The version number, the clearing and its race are gone. The price is memory: for some seconds there are two sets of prices and two stores of answers, at most 64 MB more. The word lists are shared, because they hold positions and no prices.

**How cards are held** was open until three ways were tried with all 33,210 cards of both languages, three times each on Linux ([program](experiments/store/main.go), [output](experiments/out/store.txt)):

| | Memory in use | Writing a page of 250 cards | Reading one field of all cards |
|---|---|---|---|
| **Tree only** | **59 MB** | 0.56 ms | 11 to 13 ms |
| Tree, and finished text beside it | 98 MB | 0.01 ms | 11 ms |
| Finished text only | 39 MB | 0.01 ms | 292 to 298 ms |

Tree only wins. Compressing the same page takes 2.2 ms, so the finished text would save little, and a second copy of every card could disagree with the first. Text only makes searches in a field without a word list 25 times slower. Every byte written from the tree was the same as Node's. The cards in this trial had no prices, and the word lists are not counted.

## The card tools

They are a second program, `cmd/cardtools`, with one command for each tool: `sync`, `sync-japanese`, `mapping`, `fill-gaps`, `pictures`, `coverage`, `check`, and `update`, which runs them in order. They share `internal/cards` with the server, so the rules for corrections and the rotation exist once. Nothing of them gets into the server's program, and [issue 41](https://github.com/malachithorne/openptcg/issues/131) adds a check for it.

Each tool gets what it reads and returns what it wants to write: files with their names, and a report. Only `cmd/cardtools` touches the disk, the clock and the internet. That is why two versions can be compared byte for byte.

## Who owns what runs by itself

| Goroutine | Started by | Ends when |
|---|---|---|
| One for each connection | `server.Serve` | The visitor leaves, stalls, or the polite stop is over |
| Price refresher, one download at a time | `run` in `cmd/openptcg` | The program's context ends. `run` waits for it |
| Saver of `usage/` | `run` | The same, after one last save |

**An answer that several visitors wait for belongs to none of them.** It is made with the program's context and a time limit of its own. With the first visitor's context, everybody would get an error when that one closes the page.
