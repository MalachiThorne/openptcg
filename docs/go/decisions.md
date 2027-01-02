# Decisions

Each one: what the choices were, what I chose and why, and what would change it. Numbers come from my own trials on 2027-01-01, in [`experiments/`](experiments/). Versions, dates and stars were read on the same day from each project's own pages.

Go itself, `chi`, SQLite, `slog` and "no outside service" were decided by the owner and are not discussed here.

**Decided by the owner on 2027-01-01:** today's version goes live as soon as it can, and Go follows when it is ready. The card tools move to Go too, and must be able to read TypeScript. The libraries below are approved. A trial copy may answer a share of the real questions unseen, if the README says so. Odd answers stay until after the switch.

## The libraries in one table

These three and the nine that SQLite brings are **approved, and no others**. The list will be `docs/go/libraries.txt`, and [issue 01](https://github.com/malachithorne/openptcg/issues/91) adds the check. The card tools need no library beyond them.

| Library | For | Licence | Newest version | Upkeep | What it brings along | Adds to the program |
|---|---|---|---|---|---|---|
| [go-chi/chi v5](https://github.com/go-chi/chi) | Addresses | MIT | v5.5.0, 2026-10-14 | 23,356 stars, last change 2026-12-07 | nothing | 0.07 MB |
| [golang.org/x/text](https://pkg.go.dev/golang.org/x/text) | Accents, order of text | BSD-3-Clause | v0.45.0, 2026-12-09 | By the Go team, last change 2026-12-09 | nothing | 1.6 MB |
| [modernc.org/sqlite](https://gitlab.com/cznic/sqlite) | history.db | BSD-3-Clause | v1.64.0, 2026-12-01 | 516 stars on GitLab, last change 2026-12-30 | 8, see below | the trial program with it alone has 6.5 MB |

The nine that SQLite brings: `modernc.org/libc`, `modernc.org/mathutil`, `modernc.org/memory`, `golang.org/x/sys`, `remyoudompheng/bigfft` and `google/uuid` (BSD-3-Clause), `dustin/go-humanize`, `mattn/go-isatty` and `ncruces/go-strftime` (MIT). I read the licence file of each. All fit our MIT licence; their notices go into `NOTICE`.

`google/uuid` v1.6.0 is used only on Linux and a Mac, by `modernc.org/libc`. It was missing here at first, and the owner approved it on 2027-01-02.

**Looked at and not taken:**

| Library | Licence | What it would bring | Why not |
|---|---|---|---|
| [mattn/go-sqlite3](https://github.com/mattn/go-sqlite3) v1.14.55 | MIT | needs a C compiler | Decision 1 |
| [ncruces/go-sqlite3](https://github.com/ncruces/go-sqlite3) v0.39.1 | MIT | 3 | The spare choice. Decision 1 |
| [prometheus/client_golang](https://github.com/prometheus/client_golang) v1.25.0 | Apache-2.0 | 7, and 3.3 MB | Decision 7 |
| [klauspost/compress](https://github.com/klauspost/compress) v1.21.0 | BSD-3-Clause and others | nothing | Decision 6 |

## 1. SQLite: written in Go, or the original in C?

| | modernc (Go) | ncruces (Go) | mattn (C) |
|---|---|---|---|
| Builds for ARM on any computer | yes, tried | yes, tried | only with a C compiler for ARM: "[you need gcc](https://github.com/mattn/go-sqlite3)" |
| Same rows as Node in our file | yes | yes | not tried, no C compiler used |
| Writes the file together with Node, no damage | yes | yes | not tried |
| One card's past prices | 7 µs | 20 µs | not measured |
| Trial program for ARM | 6.5 MB | 7.9 MB | - |
| SQLite inside | 3.54.1, the same as Node 24.24.0 | 3.55.0 | - |

**Chosen: modernc.** It needs no C compiler, so one command builds every platform, and a program without C is the simplest to ship. It is fast enough by far: one chart needs 7 µs, while an answer takes around a millisecond.

**Know this:** its authors ask users to keep [exactly the version of `modernc.org/libc`](https://pkg.go.dev/modernc.org/sqlite) that it names. An automatic update of libc alone must be refused. [Issue 01](https://github.com/malachithorne/openptcg/issues/91) has a check.

**What would change it:** a damaged file, or the project going quiet. All of our SQL is in one package behind Go's `database/sql`, so ncruces could replace it in one small pull request.

## 2. One module or several?

Choices: one Go module for everything, or a module for each part.

**Chosen: one.** There is one program, and nobody else imports its parts. Everything except `cmd/` and `data.go` is below `internal/`, which Go closes to others.

**What would change it:** somebody wants our search language as a library.

## 3. Where does the Go code live while both exist?

| Choice | For | Against |
|---|---|---|
| A new repository | Clean | Card data, tests and the description would exist twice and drift apart |
| A folder `go/` | Tidy | Go can only put files into the program that are below its module. `corrections/` would be outside |
| **The root, next to `src/`** | One copy of data and tests. One pull request can change both. Nothing moves at the end | For a while the root has `go.mod` and `package.json` |

**Chosen: the root.** `cmd/` and `internal/` are new names that disturb nothing. `go.mod` gets [`ignore ./node_modules`](https://go.dev/ref/mod#go-mod-file-ignore), or Go would look for code there.

**The card data goes into the program** (`go:embed`), about 11 MB. Then one file is the whole server, and nobody can start it with data of another version. The source cards (`data/base.json`) stay outside and are downloaded as today, because their repository has no licence file.

**What would change it:** the program gets too big to build quickly.

## 4. Limits and timeouts of Go's web server

| Setting | Today | In Go |
|---|---|---|
| Time for the headers | Node's 60 s, then a 408 | The same, from the first byte of each request, by the layer around the connection. `ReadHeaderTimeout` is 60 s too: it ends a connection that never asks anything |
| Address and headers | 16 KB, then our 431 | The same, counted by the layer around the connection. `MaxHeaderBytes` is above it, 64 KB, and never reached |
| A visitor who reads nothing | `MAX_STALL_MS`, 120 s | Sent 64 KB at a time, with a new limit before each |
| Content that a request announces | Answered at once, and closed after 6 s when it does not come | Half a second and at most 256 KB, then the answer with `Connection: close`. Go by itself reads the content before it sends the answer and has no time limit for that: a `GET` with `Content-Length: 5` and nothing after it held its connection and its finished answer for more than 260 s. Nobody has to send content here, so **nobody can notice** |
| The whole answer | no limit | `WriteTimeout` stays 0. It would cut off slow lines. Tried |
| Idle connections | 5 s | `IdleTimeout` 180 s, longer than [Caddy keeps its own](https://caddyserver.com/docs/caddyfile/directives/reverse_proxy) ("Default: 2m", and our Caddyfile does not change it), because a server that closes first causes errors |
| Requests in a row on one connection | 20 waiting, then closed | **No limit.** Go reads the next one only when the last is answered, so they cost no memory. The layer ends a connection when more than 20 arrive in one read, only because `test/server.test.ts` asks for it. Larger requests never reach that |
| The end of a connection | Node waits up to 1 s after a refusal | The same wherever our side ends one while more may be coming: it says that nothing more comes, and reads for up to 1 s, so that the last answer arrives. However much comes in that time, none of it is kept |
| Connections at once | no limit | A limit of 20,000 on the public port, so that memory has an end |
| HTTP/2 | no | no. Caddy and Cloudflare do that in front |
| Polite stop | 5 s | The same, in four steps: nobody new, half a second of waiting, close those that never asked, `Shutdown`. `Shutdown` at once drops visitors who are about to ask, see [issue 23](https://github.com/malachithorne/openptcg/issues/113) |

**What would change it:** the load test.

## 5. Regular expressions or code by hand?

| Where | Chosen | Why |
|---|---|---|
| A visitor's `*` and `?` | The loop of today, by hand | A pattern by a visitor must never become a regular expression, in any language |
| Splitting into words | By hand: one look at each character's script | Go's expressions have no "these letters but not those" (`--` in today's pattern). Same result for all characters |
| The search language, addresses | By hand, as today | Small and proven the same |
| Dates, `gte10`, IPv6 and the like | By hand or `regexp` with a fixed pattern | Go's `regexp` cannot be made to hang, but is slow. Not inside a search |

## 6. Compression

The same text, 800,000 bytes of cards:

| | Size | Time |
|---|---|---|
| Node today | 88,192 | 10.2 ms |
| Go's own `compress/gzip` | 92,591 | 5.7 ms |
| `klauspost/compress` | 96,427 | 4.1 ms |

The PC was busy, so only the large differences count.

**Chosen: Go's own.** It already takes about half of today's time. Finished answers are kept compressed, so each is compressed once. Brotli and zstd are not offered today, and Cloudflare adds them for visitors.

**What would change it:** the load test shows compression as the largest cost, above a quarter of the work.

## 7. Numbers for Prometheus: library or own text?

**Chosen: own text,** about 60 lines. Our charts depend on exact names, such as `openptcg_request_seconds_bucket`. The format is plain text and has not changed for years. The library brings 7 more libraries and 3.3 MB, and would add about 40 numbers of its own that nobody here looks at.

| Number | In Go |
|---|---|
| `openptcg_waiting_p99_seconds` | Today: how long the one thread was busy. In Go: how long requests waited for a work slot. The same meaning, and the same chart |
| `process_cpu_seconds_total`, `process_resident_memory_bytes` | From `/proc` on Linux. On Windows and a Mac they are left out |
| `process_start_time_seconds` | The time our program started |

**What would change it:** we want many more numbers, or traces.

## 8. Go version

**Chosen: Go 1.27,** at least 1.27.5, named in `go.mod`. Two reasons: [`encoding/json/jsontext`](https://go.dev/doc/go1.27) is new in it and writes text exactly as JavaScript does (no difference in 63,488 characters, one in 299,922 numbers, which is -0), and its Unicode tables have the same version as Node 24's (17).

Each version is [supported until two newer ones are out](https://go.dev/doc/devel/release), and 1.27.0 came on 2026-08-19. So a raise is due about once a year. Unicode tables may change then: the golden files notice.

**What would change it:** nothing soon.

## 9. Platforms

**Chosen:** images for Linux on Intel/AMD and ARM, as today. For helpers, the program also has to build and pass its tests on Windows and a Mac. No 32-bit.

## 10. What the Docker image is made of

| Choice | For | Against |
|---|---|---|
| Nothing but the program (`scratch`) | Smallest | No shell to look around with. No certificates for https: the price downloads would fail |
| **Alpine, and the program** | 4 MB. Has `wget` for the health check, a shell and certificates. The tests of the image use the shell | A few small programs more that may need updates |

**Chosen: Alpine,** the same version as today. Two things must stay: the user with **number 1000**, or the saved prices of existing servers cannot be written any more, and the folders `/app/data` and `/app/prices`.

## 11. Memory in Go

Go keeps about twice of what it uses, unless told otherwise. All 33,210 cards of both languages take 59 MB as a tree in which equal parts are stored once. That is [tried](shapes.md#two-designs-and-the-choice), and replaces an earlier and cruder trial that needed 153 MB for the English ones alone. Prices, word lists and finished answers come on top. Today's server uses 543 MB at its peak under a rush.

**Chosen:** `GOMEMLIMIT` is set in the image to 700 MB, and can be changed. Repeated texts are stored once. [Issue 10](https://github.com/malachithorne/openptcg/issues/100) has a limit of its own: all cards, both languages, in at most 150 MB.

**Measured since:** with rough versions of the missing parts, Go needed as much as TypeScript, 432 and 433 MB. With a limit of 300 MB it stayed at 300 to 307 MB and did 15 to 18% more work. The 700 MB are too high to show that Go can do with less. With the real store of answers, 400 MB instead of 700 save about 165 MB and cost 4 to 8% more work, and about 40% more in the moment after new prices, when there are two stores ([numbers](benchmarks.md#kept-answers)). **The 700 stay** until all real parts, with prices and while new ones come in, [are measured](https://github.com/malachithorne/openptcg/issues/121), see [the numbers](benchmarks.md#go-beside-typescript-after-phase-3).

**What would change it:** the free server becomes the small one with 1 GB. Then the trial copy cannot run beside the live one, see [cutover](cutover.md).

## 12. The store of finished answers, and the same question asked twice at once

**Chosen: our own,** about 120 lines. It belongs to the snapshot, so new prices bring a new, empty store. An answer begun before them lands in the old one and disappears with it. Today's version number and clearing are not needed. `golang.org/x/sync/singleflight` solves only a part.

| Question | Chosen | Why |
|---|---|---|
| What counts as memory? | What Go really takes: the content rounded up to the sizes that Go hands out, the address and an eighth, the headers, and 300 bytes for the places in the store. Headers are counted one by one, because Go's map takes twice the room from the ninth on, and the lists of `/v1` have 10 or 11 | A test fills a store with each kind of answer that the API gives, plain and compressed, and with up to 37 headers, and asks Go what it holds: 85 to 99% of the limit. The first version counted 800 bytes for all headers together. That was too little for short lists of `/v1`, which took up to 147%. Today's version counts 1,000 bytes and two for each letter of the address |
| What goes first? | Answers asked for **once**. Those asked for again have up to four fifths of the room | Today the one used longest ago goes, whoever asked for it. So somebody with made-up addresses pushes out everything. Here they push out only each other. **Different, and nobody can notice** but by the speed |
| What if somebody asks for each made-up address twice? | Then they do push out the others, as today, for twice the requests | Against that only the limits for each visitor help ([#110](https://github.com/malachithorne/openptcg/issues/110)) |
| Both forms of an answer? | Two entries, compressed and plain, as today | Nearly everybody asks for the compressed one. Keeping both together would spend three to ten times the room on a form that hardly anybody wants |
| What do those get who wait for an answer that fails? | The same refusal, at once. It is not kept, so the next one who asks tries again | As today. If each tried for themselves, 100 visitors would make one slow search into 100 |

Not counted: answers that are being made or sent at this moment. Slots ([#111](https://github.com/malachithorne/openptcg/issues/111)) and the time for slow visitors ([#112](https://github.com/malachithorne/openptcg/issues/112)) limit those. For a moment after new prices there are two stores.

## 13. Security scans

GitHub's own code scan is **not set up** today (`code-scanning/default-setup` says `not-configured`), and no workflow scans either. This is a gap that exists without Go.

**Chosen:** turn on GitHub's scan (CodeQL) for TypeScript and Go, both free for public repositories. Add `go vet`, `staticcheck`, `govulncheck` and, on Linux, `go test -race` to the checks: [issue 01](https://github.com/malachithorne/openptcg/issues/91) and [issue 02](https://github.com/malachithorne/openptcg/issues/92). Dependabot watches the Go libraries as well.

## 14. Tests in Go or in TypeScript?

**Chosen: both, by what they look at.** What can be seen from outside stays in TypeScript and judges both versions. What needs a made-up clock or a broken disk becomes a Go test beside the code. The 7 tests that `npm run judge` has to leave out belong to the second kind. So do the tests of the card tools, in phase 7.

## 15. Rules for writing Go, and the checker beside go vet

pstack has rules for TypeScript and none for Go. **Chosen:** nine short rules of our own with their sources, and `staticcheck` at a fixed version, run from outside `go.mod`. Both are in [go-rules.md](go-rules.md).

**What would change it:** pstack gets a skill for Go. Then ours shrink to what differs from it.

## 16. The shape: one snapshot, and cards as trees

**Chosen:** cards, prices and finished answers in one snapshot, and each card kept once, as a tree. The two designs, the three trials and the reasons are in [shapes.md](shapes.md).

**What would change it:** [issue 10](https://github.com/malachithorne/openptcg/issues/100) needs more than 150 MB, or writing answers costs more than compressing them.

## 17. How Go reads TCGdex's card files, written in TypeScript

The first draft of this plan said that Go cannot do this. **That was wrong.** I tried four ways on all 43,427 files of TCGdex (66.7 MB, commit `9558b1be` of 2026-12-29), and compared each file's data with that of today's `scripts/tcgdex.ts`.

| Way | Same data as today | Time on one core | Adds to the program | Licence and upkeep | Runs the files |
|---|---|---|---|---|---|
| **A reader of our own, about 450 lines** | **all 43,427** | **about 1 s** | nothing | ours | no |
| [esbuild](https://github.com/evanw/esbuild) v0.28.2 turns them into JavaScript, then our reader | 43,160. The other 267 are refused, because esbuild rewrites `undefined` and some numbers | 13.5 s | 8.2 MB in all | MIT, 40,416 stars, last change 2026-08-09 | no |
| esbuild, then [goja](https://github.com/dop251/goja) runs the result | all 43,427 | 27.2 s | 11.4 MB in all, and 4 more libraries | MIT, 7,247 stars, active | **yes** |
| [gotreesitter](https://github.com/odvcencio/gotreesitter) v0.59.0, a general parser written in Go | all 43,427 | 7.4 s | 13.1 MB in all | MIT, 615 stars, begun in February 2026, nearly all by one person | no |
| Today: TypeScript's own parser | - | 9.3 s | - | - | no |

An empty Go program has 1.5 MB. The times are without reading from the disk.

**Chosen: our own reader.** It is that small because the files are not really programs. Every one consists of imports, one constant with plain data, and an export. The reader accepts exactly that and refuses everything else, with file and line. So it cannot run anything: there is nothing in it that could.

| Further trial | Result |
|---|---|
| Whole sets, through a copy of `loadTcgdex` in Go | All 206 English sets with 21,439 cards and all 205 Japanese sets with 13,721 cards: every byte the same |
| 40,000 files damaged on purpose | **None accepted with other data, and none accepted that TypeScript finds faulty.** 9,958 read the same by both, 22,666 refused by both. 6,838 refused only by ours, where today's reader overlooks a mistake in the file. 538 refused only by ours that are correct but written in a way no real file uses, such as `0x10` |
| 10 hostile files: a call, a loop, a getter, `${}`, endless nesting and the like | All refused, the slowest after 0.85 s |

The trial is in [`experiments/tcgdex/`](experiments/tcgdex/), its summary in [`tests.txt`](experiments/out/tcgdex/tests.txt). The first version accepted 5 damaged files wrongly. The comparison found them, and now there are none.

**The price:** when TCGdex begins to write its files in another way, the weekly update stops and names the file and line. Today's tool does the same for anything that is not plain data. Nothing on the server is affected, and teaching the reader a new form takes a few lines.

**What would change it:** TCGdex starts to use real code in its files. Then gotreesitter is the next to look at, in `cmd/cardtools` only. Running the files stays out of the question, because anybody can propose a change to them.

## 18. The card tools: when, where and how

| Question | Chosen | Why |
|---|---|---|
| When? | Phase 7, after the switch | They run once a week on GitHub. Visitors gain nothing from them, and before the switch they would only delay it |
| Where? | A second program, `cmd/cardtools`, in the same module | It shares the rules for cards and corrections with the server. What only the tools need is below `internal/cardtools`, and a check stops the server from using it |
| How is it proven? | `npm run compare-tools` gives both versions the same saved input and compares every file and report, byte for byte. Then the weekly update runs in both languages for two weeks | The files in `imported/` and `mapping/` are what everybody gets |
| What happens to decisions about single sets? | They move from `scripts/sets.ts` to `rules/sets.json`, before the tools that use them | Two lists in two languages would drift apart, and JSON is easier for people who do not program |
| And `corrections/`? | Nothing. The files are JSON already | The check that explains mistakes moves, its words stay at least as clear |

**Traps found in the old tools.** Nine lines have patterns that look ahead or behind, which Go's `regexp` cannot do. JavaScript keeps the order of its maps and Go does not. Each operating system lists folders in another order. The issues name them where they matter.

**What would change it:** the original closes, and new cards have to come from somewhere else. Then a tool that reads the new source is written in Go at once.

## 19. What stays in TypeScript and JavaScript at the end

**In the product and in the card tools: nothing.** What stays is around them:

| What | Files | Lines | Worth moving? |
|---|---|---|---|
| `e2e/`: the tests that ask over HTTP, and the original's Python library | 15 | about 900 | **No.** They judge both versions because they belong to neither. Rewritten in Go, they could share a mistake with the server |
| `test/`: tests of a running server in trouble, of Caddy and of the release scripts | 17 | about 1,700 | **No,** for the same reason |
| `load/`: the load test | 2 | about 110 | **Impossible.** k6 reads only JavaScript |
| `scripts/`: programs that start these tests, such as `check`, `judge` and `load` | 11 | about 850 | **Not now.** They would be rewritten only to have one language fewer |
| `deploy/monitoring/apply.ts`: puts the charts into Grafana | 1 | 130 | **Not now.** It runs when the charts change |
| The scripts in `scripts/golden/` | new | few | **No.** They record what Node does |

So whoever works on the server needs Go, and whoever runs all checks also needs Node, as today. Whoever corrects a card needs neither. The server's image contains no Node.

**What would change it:** nobody is left who wants to keep the tests in TypeScript. Then they can move one file at a time.
