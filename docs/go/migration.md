# Moving openptcg to Go

Written on 2027-01-01. It describes `main` at `4a88bdc` and the newer tests on pull request #89 at `1122363`. No Go code for the product exists yet.

## The one page to read

**What happens.** The server that answers apps is written again in Go. Apps notice nothing: same addresses, same answers, same settings, same saved prices. Correcting a card stays exactly as it is, in the browser, in `corrections/`. After the switch, the tools that bring in new cards each week move to Go as well. They keep reading the source of those cards, which is written in TypeScript.

**The most important rule.** The original API closes on **March 1, 2027**. Today's version is finished and fast enough, so **it goes live as soon as there is a server**, as if Go did not exist. Go takes over as soon as it has passed [every check](cutover.md#before-the-switch). If that takes until April, nobody is worse off.

**In what order.**

| Phase | What you get at the end | Share of the work |
|---|---|---|
| 0. Go live with today's version | Apps can move over. Does not wait for anything below | separate |
| 1. Judge and foundation | Tests that can judge both versions, and an empty Go program that GitHub checks | 12% |
| 2. Cards and text | Go reads all cards and makes exactly the same text from them | 16% |
| 3. Search and answers | Go answers every address like today | 20% |
| 4. A server for the public | Limits, compression, polite stop, trouble on the line | 12% |
| 5. Prices, history, numbers | Downloads, past prices, charts | 12% |
| 6. Trial, switch, tidy up | **Go is live.** At least 30 days later the old server goes | 8% |
| 7. The card tools | New cards arrive each week through Go. No TypeScript is left in the product or its tools | 20% |

The shares are an estimate from the size and difficulty of the files, not a promise. Phases 4 and 5 can run at the same time. Phase 7 comes after the switch, because the tools run once a week on GitHub and visitors gain nothing from them. The [55 issues](issues.md) are in this order. Each phase ends with [a check of its own](#each-phase-and-its-check).

**How we work.** With [pstack](https://github.com/cursor/plugins/tree/main/pstack), a set of working rules for people and AI agents: settle the shape before the code, prove each step, and let somebody else check it. Newcomers can help [without it](issues.md).

**The calendar.** No days are blocked. When Go has passed every check, the owner is asked on that day and told how many days are left until March 1. Without a yes, TypeScript stays. Waiting for Go never delays going live.

**What can go wrong.**

| Risk | What protects us |
|---|---|
| The port eats the time that going live needs | Phase 0 comes first and depends on nothing here |
| Go answers almost the same, and some app stumbles over it | A program asks both versions the same questions and compares every byte. I tried the known traps in both languages: [results](#where-a-port-changes-answers-without-anybody-noticing) |
| The old version is improved meanwhile, and Go runs after it | While the port runs, `src/` gets only repairs. Each brings a test that asks over HTTP, so Go has to pass it too |
| Something goes wrong after the switch | Going back takes [two steps and a few minutes](cutover.md#back-within-minutes), and is rehearsed before. Both versions read each other's saved files: tried with both writing at once |
| Go turns out no better | It is measured against [today's numbers](benchmarks.md) after phase 3, before the second half of the work is spent |
| Two languages confuse helpers | The guide says in its first line: to fix a card you need neither |

**What the owner decided on 2027-01-01.**

1. Today's version goes live as soon as there is a server. Go follows when it is ready.
2. Everything moves to Go, the card tools too, and the Go tools must be able to read TypeScript files. [That was tried](decisions.md#17-how-go-reads-tcgdexs-card-files-written-in-typescript): a reader of our own gives the same data as today's for all 43,427 files, needs no library, and never runs a line of them.
3. The three libraries and the nine they bring are approved, as a fixed list with a check that stops any other.
4. The trial copy is approved: it answers a share of the real questions unseen for two weeks, and the README says so in one sentence.
5. Odd answers of today stay odd until after the switch. Improvements come afterwards, one by one.

---

The rest is for the people who build it. Words used below: a **package** is a folder of Go code with one job. A **goroutine** is work that Go does at the same time as other work. A **snapshot** is a set of data that is never changed, only replaced as a whole.

## What the source does today

17 files in `src/`, about 1,800 lines, no package from outside. One thread answers everybody. The full list is in the [module map](module-map.md).

1. **Start** (`start.ts`, `fetch-data.ts`): makes sure that `data/base.json` is there and belongs to this version, otherwise downloads it from GitHub, 8 files at a time.
2. **Load** (`load.ts`, `store.ts`, `legality.ts`): base cards, then `imported/`, then `extra/`. Later ones win, card by card. Then `mapping/facts.json`, `mapping/pictures.json` and `corrections/`, in this order, and the last wins. Then the Standard rotation is worked out. 21,673 English cards in 206 sets, 11,537 Japanese in 100.
3. **Prices** (`prices.ts`, `collect.ts`): reads `prices.json`, puts prices on the cards in place, downloads every 6 hours, or after 1 hour when something failed.
4. **Answer** (`server.ts`, `app.ts`, `query.ts`, `lookup.ts`, `v1.ts`): limits, then the store of finished answers, then the search.
5. **Besides** (`history.ts`, `metrics.ts`): past prices in SQLite, numbers about use on a second port.

### What the audit found

Nothing here blocks the port. They are things to know, or to repair on their own.

| Finding | Where | What to do |
|---|---|---|
| The order of keys inside attacks, abilities, legalities and one set differs from card to card: 908 attacks, 102 abilities, 1 card's legalities, 1 set | source data | The port keeps the order of each object |
| Some artists' names and rules contain control characters, such as a line break: 4 and 321 places | source data | Keep. A correction can clean the artists |
| Each search changes nothing, but new prices change the cards in place. That is safe with one thread only | `prices.ts:114` | The port uses snapshots |
| `/v2/cards?select=types.x` gives `{"types":[null]}`. A list of words, asked for something inside it, gives a `null` for each | `app.ts:72` | The port does the same |
| `/health/anything` gave 200, and a page number of 400 digits gave `"page":null` | `app.ts:31,141` | Already repaired on pull request #89: 404 and 400. The port follows the newer one |
| `/v1/cards?pageSize=2.5` was accepted and said `Page-Size: 2.5` | `v1.ts:70` | Already repaired there too |
| No program scans the code for security holes: GitHub's own scan is not set up, and no workflow does it | `.github/` | [Issue 02](https://github.com/malachithorne/openptcg/issues/92) turns it on for both languages |
| `npm run load` always starts the TypeScript server | `scripts/load.ts:39` | [Issue 33](https://github.com/malachithorne/openptcg/issues/123) |
| The recorded answers of the original API can only judge TypeScript so far | `test/compat.test.ts`, `test/v1.test.ts` | [Issue 03](https://github.com/malachithorne/openptcg/issues/93). It waits for nothing |

## The Go program

```
go.mod, go.sum
data.go                 puts corrections/, imported/, mapping/, extra/ and rules/ into the program
cmd/openptcg/           the program: starts the server, or runs one of its commands
cmd/cardtools/          a second program for the weekly update. Phase 7, never on the server
internal/config/        settings
internal/jsonvalue/     JSON that keeps its order
internal/text/          folding, words, order of text, numbers as JavaScript reads them
internal/carddata/      downloads the source cards
internal/cards/         cards, sets, corrections, rotation
internal/search/        the search language, word lists, sorting
internal/api/           the addresses of /v2, /ja/v2, /v1 and /health
internal/answers/       finished answers
internal/limit/         limits for each visitor
internal/prices/        downloads and prices.json
internal/history/       history.db
internal/metrics/       numbers about use
internal/server/        connections, compression, errors, polite stop
internal/cardtools/     reading TCGdex and the shops' lists, for cmd/cardtools only
rules/                  decisions that people edit: the Standard marks, and later single sets
```

One program with these commands: nothing (starts the server), `fetch-data`, `collect-prices`, `backfill-prices`, `healthcheck`.

### Six rules for the design

The types and signatures between the packages are settled in [shapes.md](shapes.md), and they compile. These are the rules behind them.

1. **JSON keeps its order.** A card is not a Go struct with fixed fields. It is a small tree of our own: text, number, list, or object with its keys in order. The standard library's `encoding/json/jsontext`, new in Go 1.27, reads and writes the pieces and keeps their order. With structs, 618 cards would change. With Go's maps, all 21,673 would.
2. **A card is kept once, as a tree.** Answers are written from it. Finished text beside each card would save 0.55 ms for a page of 250, whose compression alone takes 2.2 ms, and would be a second copy that can disagree with the first. Three ways were [tried](shapes.md#two-designs-and-the-choice).
3. **Snapshots.** Cards, sets, prices and the finished answers made from them belong to one snapshot behind an `atomic.Pointer`. New prices make a new snapshot with an empty store of answers, so nothing has to be cleared. The word lists hold no prices and are shared. A request uses one snapshot from its first line to its last. `go test -race` has to pass.
4. **Work slots.** As many requests may calculate at once as there are processor cores. The others wait in a line. Without this, a visitor's time (`MAX_VISITOR_MS`) and a search's limit (`MAX_SEARCH_MS`) would also count the time in which others were served. The wait for a slot becomes the number `openptcg_waiting_p99_seconds`, which means the same as today.
5. **Each visitor's answer is made before it is sent.** `Content-Length`, ETag and the store of finished answers need that. Answers are at most about 0.8 MB.
6. **The line to the visitor is ours.** Go's web server answers some bad requests by itself, in a form that web pages cannot read. A thin layer around the connection replaces those, see below.

### Logs and lines that others wait for

`slog` writes the log. These words have to appear in it, because the tests and the price job wait for them: `cards on port <number>`, `Metrics on port <number>`, `Prices updated`, `TCGplayer price refresh failed`, `Cardmarket price refresh failed`, `Price history is off`. The text form of `slog` puts a message with spaces in quotes, which the tests' patterns allow.

## Where a port changes answers without anybody noticing

Each was tried in both languages on one computer, with Node 24.24.0 and Go 1.27.5, on all real cards. The programs are in [`experiments/`](experiments/) with their results in `out/`.

### Text

| Question | Result | Verdict |
|---|---|---|
| Accents, capitals, full and half width, ハ and バ | `fold` written in Go with `golang.org/x/text/unicode/norm` gives the same for **all 1,112,064 characters** and all 84,037 texts on cards. Both use Unicode 17 | **Same.** One exception: two capital Σ at the end of a word differ with `strings.ToLower`. `cases.Lower` gives the same there, but not after 267 small raised letters such as ʰ. `internal/text` has the rule itself, about 20 lines, and is the same for every character before and after a Σ. No card has one |
| Words, also in Japanese without spaces | Same for every character after each of five kinds of letter, and for all 84,037 texts | **Same** |
| Order of text | Go's `collate` package follows rules from 2013 (CLDR 23), Node those of 2025 (CLDR 48). With its option for numbers, **16 neighbours are the other way round** in the list of all 83,859 texts. Visible for `orderBy=id` and `orderBy=-set.updatedAt`, because it mishandles zeros: `2023/09/22 00:00:00` comes after `15:00:00` | **Different, and this is how the port gets it the same:** put the number of digits in front of each number, and do not use that option. That leaves 9 pairs in long Japanese texts, whose kanji moved in the rules since. A table of the 20,992 common kanji in today's order, made once by Node, settles those. With both, **all 77 fields of all cards have the same order**, also in what counts as equal. Made-up texts showed two more changes, which no field has yet: “ and ” now count as variants of ", and ①, ² and 〇 come after all numbers. `internal/text/key.go` knows both. Signs that no card has can still differ: the test that runs over all cards names one with the card that brings it |
| Length and cuts | JavaScript counts an emoji as two. No card has such a character | **Different, and nobody can notice:** only `?` in a search for an emoji, and the 200-character limit of a stored search text |
| Spaces | JavaScript takes U+FEFF as a space and U+0085 not. Go the other way round. Two flavour texts contain U+FEFF | **Different, and this is how:** a list of spaces of our own, for the search language, for `trim` and for numbers |

### JSON

| Question | Result | Verdict |
|---|---|---|
| Order of keys | Attacks have 4 orders, abilities 2, sets 3 | **Different, and this is how:** the ordered tree, read and written with `jsontext`. Tried on all 21,673 cards with prices: every byte the same |
| `&`, `<`, `>` | Go writes `\u0026`. 13,685 cards would change, every "Pokémon & Nintendo" included | **Different, and this is how:** `jsontext` does not do that. `json.Marshal` is never used for an answer |
| U+2028 and U+2029 | The older `encoding/json` always escapes them, `jsontext` does not. No card has one | **Same** with `jsontext`, for all 63,488 characters of the basic range |
| Half of an emoji (`\ud800`) | JavaScript keeps it, Go replaces it. No card has one | **Different, and nobody can notice:** it can only come from a broken source file |
| Numbers | Same for 299,921 of 299,922 numbers, also 1e21 and 1e-7. Only -0 differs | **Different, and this is how:** -0 is written as 0. Numbers from a shop are read and written again, never copied as text: `399.90` has to become `399.9` |
| Empty and missing | A Go list that was never made becomes `null` and not `[]` | **Different, and this is how:** the tree knows missing, null and empty apart |
| Fields we do not know | Cards pass on only the 26 fields in `ORDER`. Sets, attacks and abilities pass on everything | **Same** with the tree |
| `select` | Keys come in the order of the question. Names such as `__proto__` give nothing | **Same** with the tree. [Odd cases recorded](experiments/out/quirks.txt) |

### Addresses and searches

| Question | Result | Verdict |
|---|---|---|
| Reading an address | 300,000 made-up odd addresses. Go's `net/url` reads 108,260 paths and another 5,622 questions in another way: `;`, a lone `%`, `\`, `/../`, broken UTF-8 | **Different, and this is how:** a reader of our own, about 60 lines. It gave **the same for all 300,000** |
| The name of a computer in the address | `http://x/v2/sets` and `//x/v2/sets` are answered today, and `//` is a 400. 40,000 made-up ones: the same. Our reader does not look for a number that is no IP address (`//1.2.3.4.5/`) or a broken name with letters beyond ASCII, and refuses programs other than http and https (`ftp://x/v2/sets`) | **Different, and nobody can notice:** nobody writes those to reach this API |
| A lone `%` in the path | Go's server answers by itself, in plain text, before our code runs | **Same.** The layer around the connection hides the `%` from Go, and our own reader sees it: 400 for `GET`, 204 for `OPTIONS`, 405 for `POST`, and `/health#%` is answered |
| Letters such as `é` without escaping | Today a 400. Go accepts them | **Different, and this is how:** refuse bytes above 127 in the address, for now. An improvement for later |
| Numbers typed by visitors | `Number("0x10")` is 16 and `Number("")` is 0. Go's `ParseFloat` refuses both, but accepts `1_000`, `inf` and `infinity`. 18 of 39 cases differ | **Different, and this is how:** `text.JSNumber` with these 39 cases as its test. Used in ranges, and in `/v1` for pages |
| Regular expressions | Today uses them only for fixed patterns, and a loop for `*` and `?` | **Same.** The loop is carried over. Go's own `regexp` is never given a visitor's text |
| Repeated parameters | `/v2` takes the first, `/v1` applies all | **Same** with our own reader |

### HTTP

| Question | Result | Verdict |
|---|---|---|
| ETag | It is made from the uncompressed text | **Same** once the JSON is the same. That makes it the best tool for comparing |
| gzip | Other bytes, and 5% larger: 92,591 against 88,192 for 800,000. Less work in Go: 5.7 ms against 10.2 | **Different, and nobody can notice:** the unpacked content is the same |
| HEAD and OPTIONS | The `chi` router answers both with 405 by itself | **Different, and this is how:** a step before the router answers OPTIONS and refuses other methods. HEAD is treated as GET |
| `//` and `/` at the end | `chi` answers 404, today 200 | **Different, and this is how:** the router gets the address after our own reader |
| Unknown methods | Today 400 for invented ones and TRACE, 405 for POST and the like | **Different, and this is how:** a fixed list |
| Header names | Today small letters, Go writes `Content-Type` | **Different, and nobody can notice:** the HTTP standard says that case does not matter, and Caddy and Cloudflare in front change it anyway |
| `Connection: keep-alive` and `Keep-Alive: timeout=5` | Go does not send them | **Different, and nobody can notice:** in HTTP/1.1 open connections are the rule. The port keeps idle ones longer than 5 s, which is kinder to Caddy |
| `Vary` on a refused request | Node refuses letters without escaping and invented methods before our code runs, and sends no `Vary`. In Go the same 400 comes from our code and has it. With a broken full address (`http://[x/`) it is the other way round | **Different, and nobody can notice:** nothing keeps a 400 |
| Questions in HTTP/1.0 | Node answers with `HTTP/1.1` in the first line, Go with the version of the question | **Different, and nobody can notice:** every program that asks in 1.0 reads an answer in 1.0 |
| No `Host` header | Today an empty 400 | **Different, and better:** a 400 in our own form |
| CONNECT | Today the connection ends without a word | **Different, and better:** our 405 says what is wrong |
| Two `Host` lines, or one that is no name | Today answered. Go refuses them, as [RFC 9112, 3.2](https://www.rfc-editor.org/rfc/rfc9112#section-3.2) asks for | **Different, and nobody can notice:** a 400 in our own form. [Caddy in front](experiments/out/caddy.txt) passes none of them on today |
| `HTTP/0.9` and `HTTP/2.0` in the first line | Today answered. Real HTTP/2 does not look like this | **Different, and nobody can notice:** a 400 in our own form. [Caddy in front](experiments/out/caddy.txt) passes none of them on today |
| `HTTP/1.2`, lines that end with a line feed alone, a header over two lines | Today a 400. Go accepts them | **Same.** The layer refuses them |
| Both `Content-Length` and `Transfer-Encoding` | Today a 400. Go accepts it and goes by the pieces. That is how a request is smuggled past a program that goes by the length. [Cloudflare refuses it](https://developers.cloudflare.com/support/troubleshooting/http-status-codes/4xx-client-error/error-400/) with a 400. [Caddy](experiments/out/caddy.txt) takes the length out and passes the rest on, so behind it we never see both ([golang/go#65505](https://github.com/golang/go/issues/65505)) | **Same.** The layer refuses it. So does it with two lengths and with a length that is no number, as today |
| `Transfer-Encoding: gzip, chunked`, or pieces in HTTP/1.0 | Today answered. Go refuses the first, and reads the content of the second as the next request | **Different, and nobody can notice:** a 400. In doubt about where a request ends, we refuse, and nobody has to send content here. [Caddy in front](experiments/out/caddy.txt) refuses the first, and passes the second on without its content |
| `Transfer-Encoding: gzip` or `identity` alone | Today two answers: a 200 or 405, and then a 400 for what follows | **Different, and nobody can notice:** only the 400. Nobody can say where such a request ends, and [Caddy in front](experiments/out/caddy.txt) refuses `gzip` today, too |
| Empty lines in front of a request | Today passed over. Go refuses them | **Same.** The layer passes over them |
| `Expect` with something unknown | Both answer 417 without content. Node writes it in pieces and keeps the connection, Go closes it | **Different, and nobody can notice:** a web page cannot send this header, and [Caddy in front](experiments/out/caddy.txt) answers it by itself |
| `Expect: 100-continue` without any content | Today a `100 Continue` comes before the answer. Go sends it only when content is announced | **Different, and nobody can notice:** it means "go on and send the content", and there is none. The answer itself is the same |
| Headers behind content in pieces (trailers) | Today read, and refused when one is not proper, such as a second `Content-Length` | **Same** for proper ones. The layer passes over all of them and keeps none, so a wrong one is not refused |
| A piece of content whose size is not clear | Today the answer, and then a 400 for what follows | **Same.** The layer ends the content there. A size with more than 16 digits is not clear either, where Node accepts zeros in front |
| Many requests at once on one connection | Today the connection ends when more than 20 wait, mostly without any answer | **Different, and this is how:** Go answers them one at a time, so they cost no memory, and no limit is needed. When more than 20 whole requests arrive in one read of about 4 KB, the connection ends after 20 answers. That is only there because `test/server.test.ts` asks for it, and **it is no protection**: with 400 bytes of headers each, 600 are all answered and the connection stays. The limits for each visitor ([#110](https://github.com/malachithorne/openptcg/issues/110)) have to count every one of them |
| The last answer when more is on its way | Today it arrives. Go closes at once, and the system then throws away what the visitor has not read yet. Proved with 2 MB behind a refused request | **Same.** Wherever our side ends a connection with content or requests still coming, it says so and goes on reading for up to a second |
| Content of more than 256 KB, or slower than half a second | Today read to its end, and the connection stays | **Different, and nobody can notice:** the answer is the same and arrives, and then the connection ends. Requests behind it on the same connection are not answered, and the visitor has to send them again. Nobody has to send content here |
| The connection after a 400 | Node ends it after the 400s that it gives before our code runs: invented methods, `TRACE`, letters without escaping, no slash in front. In Go they come from our code, and the connection stays. With a broken full address it is the other way round | **Different, and nobody can notice:** the next request gets its answer either way |
| Two spaces in the first line | Today answered. The standard ([RFC 9112, 3](https://www.rfc-editor.org/rfc/rfc9112#section-3)) has exactly one | **Different, and nobody can notice:** a 400. [Caddy in front](experiments/out/caddy.txt) refuses it today, too |
| `Connection: Upgrade` with another request in the same packet | Today only the first is answered, and the connection stands still | **Different, and better:** both are answered. We change to no other protocol, so the next bytes are an ordinary request |
| `http://a%41/health`: a `%` in the name of a computer | Today answered. Go refuses it | **Same.** The layer hides it from Go as well |
| Too long an address | Today 431 above 16 KB for address and headers together | **Same.** The layer counts and writes our own 431. 15 KB passed and 17 KB was refused, as today. The exact limit can differ by a few bytes. Node also refuses very many headers that are short: 2,500 empty ones are a 431 today and answered by Go. [Caddy in front](experiments/out/caddy.txt) refuses them by itself |
| A repeated `X-Forwarded-For` | Node joins them and we take the last. Go's `Header.Get` gives **the first, which the visitor can choose** | **Different and dangerous. This is how:** join all, take the last. `npm run compare` cannot see it, because the limits are off there. [#110](https://github.com/malachithorne/openptcg/issues/110) brings a test that asks over HTTP, and a Go test beside the code |
| Visitors who read slowly | Go's `WriteTimeout` also cuts off a slow visitor who does keep reading. Tried on Linux | **Different, and this is how:** send 64 KB at a time and set the limit again before each. Then a slow visitor got everything, and one who read nothing was cut off |
| Polite stop | One browser connection that had asked nothing held Go's `Shutdown` up for 5.3 to 5.9 s. We stop after 5. And **somebody who had connected before the stop and asked 0.2 s after it got no answer**: once `Shutdown` has begun, Go reads the question and hangs up (`net/http/server.go:2084` in Go 1.27.5) | **Different, and this is how:** take nobody new in, wait half a second, close connections that never asked, and only then call `Shutdown`. Tried three times on Linux: about 1 s, and [everybody got an answer](experiments/out/stop.txt) |

### Dates, prices and files

| Question | Result | Verdict |
|---|---|---|
| The date of TCGplayer's prices | The shop writes `2026-12-30T20:06:05+0000`. Today's code turns it into the day in UTC. Go needs to be told this form | **Same** once it is told, with other forms as a test. A date that cannot be read counts as a failed download, as today |
| Cents | `Math.round(price * 100)`. Go's `math.Round` does the same for prices above zero; a trial with the same rule gave the same bytes | **Same.** A price above 42,949,672.95 stops the save today. Go would quietly store nonsense, so it has to check |
| `history.db` | 34,943 rows read by Node and by two Go libraries: same fingerprint. Then Node and Go wrote 50,000 prices each **into the same file at the same time**, and both read the same 39,943 rows afterwards. SQLite's own check found no damage | **Same, also going back** |
| `prices.json` | Product numbers come in rising order because JavaScript sorts such keys | **Different, and nobody can notice:** both versions look products up by number. Cardmarket's fields that we do not use are kept |
| Shops | One request at a time to tcgcsv.com with 100 ms between them, nothing when its date is the same, 4 tries with 1.5, 3 and 4.5 s between them, 60 s for each, our name in `User-Agent`. The archive: 30 s between days, 15 minutes after a refusal | **Same** once written. A test with a made-up shop counts the requests and the pauses |

## How the work is done

- **One issue, one pull request, one check.** Each issue names the command that proves it.
- **TypeScript is the judge until the switch.** Its answers are right by definition, apart from the differences named above.
- **Golden files.** Small experiments in Node write what today's code does into `internal/*/testdata/`, and Go tests compare. They stay when the TypeScript server goes.
- **No Go code is made by machine from the TypeScript.** The result would be TypeScript with other brackets. The port follows the six rules instead.
- **Main stays releasable all the time.** Until the switch, `live` is the TypeScript image, and Go changes nothing about it.

### With pstack

[pstack](https://github.com/cursor/plugins/tree/main/pstack) is a set of short working rules: playbooks for a kind of task, skills for one step, principles for decisions. Look for a copy in `~/.agents/pstack`. Below, `<pstack>` is that folder. Start with `skills/poteto-mode/SKILL.md`, in Claude Code with `docs/harness/claude-code.md` before it.

**The project's `AGENTS.md` wins over pstack.** It differs in three ways: no runtime dependencies (for Go, the fixed list that the owner approved), comments stay when they say why, and people decide what is published.

**Each agent's brief begins with this line:** `Read <pstack>/skills/poteto-mode/worker.md before anything else.` Write the full path of the folder on your computer there, but never into a public text.

| When | What | Where it is settled |
|---|---|---|
| The whole plan | Playbook multi-phase-plan: one change for each pull request, each with its own proof | [The issues](issues.md) |
| Before code | Skill architect: types and signatures between packages, two designs, one choice | [shapes.md](shapes.md). Changed first when it does not fit |
| A question that a run can settle | Playbook prototype: try it, do not discuss it | [`experiments/`](experiments/) |
| A part that exists in TypeScript | Playbook refactoring: pin today's behaviour, build, compare | The golden files and `npm run compare` |
| A part that is new, such as work slots | Playbook feature | |
| Before any number is believed | Skill benchmark-checklist | [The rules](benchmarks.md#the-rules-for-the-final-numbers) |
| Before the pull request | Its text has `Why`, `What changed`, `Scope`, `Tradeoffs`, `Blast Radius`, `Verification`, at most 40 lines | Playbook opening-a-pr |
| **Before merging** | Somebody who did not write it runs the proof, and writes PASS or FAIL under the pull request. Green checks alone are not enough | Playbook shipping |
| Before merging [10](https://github.com/malachithorne/openptcg/issues/100), [20](https://github.com/malachithorne/openptcg/issues/110), [26](https://github.com/malachithorne/openptcg/issues/116), [32](https://github.com/malachithorne/openptcg/issues/122), [42](https://github.com/malachithorne/openptcg/issues/132) and [47](https://github.com/malachithorne/openptcg/issues/137) | Skill interrogate: several reviewers try to break it, and only what they can show counts | The issue itself |
| A change to what is live | Skill blast-radius: find the one fact it is safe because of, and prove it by a run | [18](https://github.com/malachithorne/openptcg/issues/108), [32](https://github.com/malachithorne/openptcg/issues/122), [35](https://github.com/malachithorne/openptcg/issues/125), [40](https://github.com/malachithorne/openptcg/issues/130), [54](https://github.com/malachithorne/openptcg/issues/144) |

### Each phase and its check

A phase is over when its check passes on `main`. The next one does not start before, except where the [issues](issues.md#what-can-run-at-the-same-time) say so.

| Phase | Playbook | The check |
|---|---|---|
| 1 | feature | `npm run judge -- "node src/server.ts"` passes with the recorded answers. `npm run compare` finds nothing between two equal servers, and `npm run compare-mistakes` finds every mistake that is put in |
| 2 | refactoring | The fingerprint of all 306 sets and 33,210 cards is the same from both versions. Memory below 150 MB. **That is the cards and word lists in use** (76 to 79 MB), not the process: it has 169 MB after the start and 154 MB after three quiet minutes. The rest is free room between the objects, leftovers from loading, and the program itself |
| 3 | refactoring | `npm run e2e` and `npm run compare` with `--without-prices`: no difference in 100,000 questions. **Then measure, and decide whether to go on** |
| 4 | refactoring, and feature for the work slots | `test/server`, `limits` and `reliability` with `SERVER_COMMAND`, and `npm run endurance`, on Linux |
| 5 | refactoring | `npm run judge -- "./openptcg"` passes completely. Each version starts with the files of the other |
| 6 | shipping, and refactoring for the last issue | The list ["Before the switch"](cutover.md#before-the-switch), then ["When may the old version go?"](cutover.md#when-may-the-old-version-go) |
| 7 | refactoring | `npm run compare-tools` finds no difference for any tool, and the weekly update ran two weeks in both languages with the same result |

### Where the plan departs from pstack, and why

| pstack says | Here | Why |
|---|---|---|
| migrate-callers-then-delete-legacy-apis: change all callers and delete the old in one go | Two versions stand side by side until 30 days after the switch | The principle itself is for code without outside users. Ours cannot be changed by us, and the way back needs the old version. Inside the repository it holds: [issue 55](https://github.com/malachithorne/openptcg/issues/145) |
| outcome-oriented-execution: breakage in between is acceptable | Not for a moment on `main` | The original closes on March 1. Every commit must be able to go live. What the principle is right about: temporary things need an end, so [issue 40](https://github.com/malachithorne/openptcg/issues/130) and [issue 55](https://github.com/malachithorne/openptcg/issues/145) list and remove them |
| Every pull request has a live check | Until [issue 16](https://github.com/malachithorne/openptcg/issues/106) there is no Go server to ask. The real cards and today's output take its place | The parts would otherwise wait for each other |
| tdd: only for a bug, or when asked | A golden file comes before the code in each ported part | That is the pin that the playbook refactoring asks for |
| no-comments: delete comments | Comments that say why stay | `AGENTS.md`. Many readers do not write code |
| Agents may merge and act outside without asking | The owner decides about releases, the trial, the switch and every message to others | `AGENTS.md`, and the switch cannot be made unseen |
| Steps that need Cursor, such as its cloud agents and `/deslop` | Left out | Not everybody here has it |

## What stays in TypeScript

**In the product and the card tools: nothing.** The 15 card tools have about 1,200 lines. They become one Go program, `cardtools`, which is not part of the server. Each has an issue of its own and has to write the same files as before, byte for byte.

**Corrections do not change.** The files in `corrections/` are JSON and not TypeScript. People edit them in the browser as before. The check that explains a mistake in plain words moves to Go in [issue 53](https://github.com/malachithorne/openptcg/issues/143), with words at least as clear. Decisions about single sets, which stand in code today, become a JSON file as well: [issue 43](https://github.com/malachithorne/openptcg/issues/133).

**Around the product, TypeScript and JavaScript stay:** the tests that ask over HTTP, the load test, and the helper programs that start them. Moving them brings nothing, and something would be lost: they judge both versions only because they belong to neither. [Decision 19](decisions.md#19-what-stays-in-typescript-and-javascript-at-the-end) has the list.

**Until the end of phase 7**, about 250 lines exist in both languages, because the old tools also put cards, corrections and the rotation together. A test keeps them equal: it compares a fingerprint of all cards from both, on every pull request. It goes with the old tools.

## Done means

| The order says | How we know |
|---|---|
| Existing API clients require no code changes | The comparer finds no difference in 100,000 questions, and the original's Python library passes |
| All existing compatibility and regression tests pass | `npm run judge -- "./openptcg"`, and the recorded answers of the original |
| Settings and saved data remain supported | Every line of the [matrix](compatibility.md) has a test |
| No required service besides | `docker run` with nothing else answers |
| Single container | The same image name, the same two folders |
| Measured against TypeScript | The Go column in [benchmarks.md](benchmarks.md) is filled by the same scripts |
| TypeScript stays until validation is complete | The old server is removed in [issue 40](https://github.com/malachithorne/openptcg/issues/130), at the earliest 30 days after the switch. The card tools follow in [issue 55](https://github.com/malachithorne/openptcg/issues/145), after two weeks in which both versions wrote the same files |
