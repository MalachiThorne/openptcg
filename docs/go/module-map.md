# Module by module

Every file in `src/`, `scripts/`, `load/`, `e2e/`, `test/` and `deploy/`: 114 files. The list is the one of `main` (4a88bdc) together with the newer tests on pull request #89 (1122363), where sizes are taken from. [`experiments/module-map.mjs`](experiments/module-map.mjs) writes this page and stops when a file in git is missing here or the other way round.

**In one sentence:** the 1838 lines in `src/` and four scripts become Go, the tools that prepare card data follow after the switch, and the tests that ask over HTTP stay, because they do not care which language answers.

| What happens | Files | Lines | Meaning |
|---|---|---|---|
| PORT | 21 | 2081 | Becomes Go. Those marked "and KEEP" also stay in TypeScript until the card tools have moved |
| LATER | 26 | 1932 | Becomes Go in phase 7, after the switch: the card tools and their tests |
| REWRITE | 8 | 462 | A test of one part. Written again in Go next to that part |
| CHANGE | 12 | 1345 | Stays, with a small change so that it fits both versions |
| STAYS | 46 | 3141 | Nothing changes |
| GOES | 1 | 27 | Not needed once the TypeScript server is removed |

"Depends on" names files of this project first (without `src/` in front), then what comes from Node or a package.

## src/: the server

| File | What it does | Size | Depends on | What happens | Go package, or why |
|---|---|---|---|---|---|
| `answers.ts` | Keeps finished answers within a fixed memory; makes each only once at a time | 66 lines, 3.3 KB | - | **PORT** | `internal/answers` |
| `app.ts` | The addresses of /v2, /ja and /health; sorting, pages, chosen fields; all error answers | 160 lines, 9.1 KB | `query`, `history`, `lookup`, `prices`, `store`, `v1` | **PORT** | `internal/api`; sorting goes to `internal/search` |
| `collect.ts` | Saves prices.json whole or not at all; when to look again; missed days | 70 lines, 3.9 KB | `prices`, `settings`, `store`; fs/promises | **PORT** | `internal/prices` |
| `history.ts` | history.db: one price for each product and day | 120 lines, 7.2 KB | `prices`; sqlite, timers/promises | **PORT** | `internal/history` |
| `http.ts` | ETag, If-None-Match, who accepts gzip | 16 lines, 0.8 KB | crypto | **PORT** | `internal/server` |
| `legality.ts` | Which cards are Standard; sets made for play at home | 35 lines, 2.3 KB | `types` | **PORT and KEEP** | `internal/cards`. The list of marks moves to `rules/standard.json`, which both read |
| `limit.ts` | Requests, server time and unread answers for each visitor | 86 lines, 4.4 KB | `app` | **PORT** | `internal/limit` |
| `load.ts` | Reads the card files, the links and the corrections | 35 lines, 2.4 KB | `settings`, `legality`, `store`, `types`; fs/promises | **PORT and KEEP** | `internal/cards`. The TypeScript copy stays until the card tools are in Go |
| `lookup.ts` | Word lists, so that a search does not read every card | 64 lines, 3.7 KB | `query` | **PORT** | `internal/search` |
| `metrics.ts` | Numbers about use, a file for each day, Prometheus text | 187 lines, 11.2 KB | `collect`; crypto, fs/promises, perf_hooks | **PORT** | `internal/metrics` |
| `prices.ts` | Downloads from both shops, refuses bad files, puts prices on cards | 133 lines, 8.4 KB | `settings`, `store`, `types` | **PORT** | `internal/prices`. `priceType` and the pause also stay for the card tools |
| `query.ts` | The search language: reading, folding, words, wildcards, ranges, time limit | 300 lines, 13.3 KB | `settings` | **PORT** | `internal/search`; folding and words go to `internal/text`. Folding also stays for the card tools |
| `server.ts` | The running program: connections, limits, compression, price refresh, polite stop | 266 lines, 14.4 KB | `answers`, `app`, `collect`, `history`, `http`, `limit`, `load`, `metrics`, `prices`, `query`, `settings`; http, crypto, fs/promises, url, net, stream, util, zlib | **PORT** | `internal/server` and `cmd/openptcg` |
| `settings.ts` | Reads the settings and refuses mistakes | 41 lines, 2.1 KB | path, url | **PORT** | `internal/config`, one struct read once at the start |
| `store.ts` | Puts cards, sets and corrections together; order of fields; order of text | 99 lines, 6.3 KB | `types`, `legality`, `query` | **PORT and KEEP** | `internal/cards`; ordering goes to `internal/text` |
| `types.ts` | The shape of a card, a set, a price and a correction | 60 lines, 2.0 KB | - | **PORT and KEEP** | `internal/cards`. The TypeScript copy stays until the card tools are in Go |
| `v1.ts` | The older /v1 shapes and filters | 100 lines, 6.5 KB | `query`, `app`, `store`, `types` | **PORT** | `internal/api` |

## scripts/: programs that people and GitHub run

| File | What it does | Size | Depends on | What happens | Go package, or why |
|---|---|---|---|---|---|
| `backfill-prices.ts` | Past TCGplayer prices from tcgcsv.com's archive | 103 lines, 5.5 KB | `history`, `load`, `prices`, `settings`; child_process, fs, fs/promises, os, path, timers/promises, url, util | **PORT, last** | `openptcg backfill-prices`. Used once, so nothing waits for it |
| `build-mapping.ts` | Writes mapping/links.json | 77 lines, 5.1 KB | `scripts/links`, `scripts/match`, `scripts/shops`, `scripts/tcgdex`, `load`, `types`, `scripts/sets`; fs/promises, url | **LATER** | `cardtools mapping`. [Issue 47](https://github.com/malachithorne/openptcg/issues/137) |
| `check.ts` (newer branch) | Everything GitHub checks, on your computer | 98 lines, 5.8 KB | `scripts/fetch-data`; child_process, crypto, fs, url | **CHANGE** | Gets the Go parts |
| `collect-prices.ts` | The price job without a server | 81 lines, 4.2 KB | `collect`, `history`, `load`, `prices`, `settings`, `scripts/fetch-data`; child_process, fs/promises, url, util, zlib | **PORT** | `openptcg collect-prices` |
| `contract.ts` (newer branch) | Would a change to openapi.yaml break an app? | 75 lines, 4.9 KB | child_process, fs/promises, os, path, url, util | **STAYS** | Reads only the description |
| `convert.ts` | TCGdex's card form to ours | 175 lines, 12.9 KB | `scripts/tcgdex`, `store`, `types` | **LATER** | `internal/cardtools/convert`. [Issue 45](https://github.com/malachithorne/openptcg/issues/135) |
| `coverage.ts` | Lists what we lack | 24 lines, 1.4 KB | `load`, `scripts/sets`, `scripts/shops`; url | **LATER** | `cardtools coverage`. [Issue 52](https://github.com/malachithorne/openptcg/issues/142) |
| `e2e.ts` | Runs the end-to-end tests | 27 lines, 1.4 KB | `test/server`; child_process, fs/promises, path, url | **STAYS** | Judges both versions with SERVER_COMMAND |
| `endurance.ts` (newer branch) | Do memory and connections stop growing? | 68 lines, 4.7 KB | `test/server`; net, timers/promises | **STAYS** | Takes SERVER_COMMAND |
| `faults.ts` (newer branch) | Puts faults into the code to test the tests | 244 lines, 19.1 KB | child_process, fs/promises, os, path, url | **CHANGE** | Gets a list of faults for the Go files; the descriptions stay |
| `fetch-data.ts` | Downloads the source cards at a fixed version | 54 lines, 2.7 KB | `settings`; fs/promises | **PORT and KEEP** | `internal/carddata`, `openptcg fetch-data`. Kept while the card tools need base.json |
| `fill-gaps.ts` | Writes mapping/facts.json | 63 lines, 4.2 KB | `load`, `store`, `types`, `scripts/shops`, `scripts/tcgdex`; fs/promises, url | **LATER** | `cardtools fill-gaps`. [Issue 50](https://github.com/malachithorne/openptcg/issues/140) |
| `folder.ts` | Writes card files safely | 18 lines, 1.0 KB | fs/promises | **LATER** | `internal/cardtools/folder`. [Issue 44](https://github.com/malachithorne/openptcg/issues/134) |
| `front.ts` | Caddy as on the real server, for tests | 59 lines, 4.0 KB | child_process, fs/promises, net, path, tls, yaml | **STAYS** | Only knows an address |
| `image.ts` (newer branch) | Checks the Docker image | 39 lines, 2.3 KB | child_process, url | **CHANGE** | Takes the name of a Dockerfile |
| `judge.ts` (newer branch) | Runs all outside tests against another server | 18 lines, 1.3 KB | child_process, url | **STAYS** | This is the judge of the port |
| `links.ts` | Product numbers from a TCGdex card | 18 lines, 1.1 KB | `types`, `scripts/tcgdex` | **LATER** | `internal/cardtools/match`. [Issue 47](https://github.com/malachithorne/openptcg/issues/137) |
| `load.ts` | Starts a server and the rush | 136 lines, 9.3 KB | `load/crowd.js`, `scripts/front`; child_process, fs/promises, os, path, url | **CHANGE** | Has to start any server. Today it always starts src/server.ts |
| `match.ts` | Decides which shop product a card is | 117 lines, 8.1 KB | `store`, `types`, `scripts/shops` | **LATER** | `internal/cardtools/match`. [Issue 47](https://github.com/malachithorne/openptcg/issues/137) |
| `pictures.ts` | Looks for broken pictures, writes mapping/pictures.json | 86 lines, 5.5 KB | `load`, `store`, `types`, `scripts/sets`, `scripts/tcgplayer`; fs/promises | **LATER** | `cardtools pictures`. [Issue 51](https://github.com/malachithorne/openptcg/issues/141) |
| `sets.ts` | Decisions about single sets | 73 lines, 5.7 KB | `scripts/shops`, `scripts/tcgplayer` | **LATER** | `rules/sets.json`, a file that people edit, and `internal/cardtools/rules`. [Issue 43](https://github.com/malachithorne/openptcg/issues/133) |
| `shops.ts` | The shops' product lists | 88 lines, 5.6 KB | `prices`; fs, fs/promises, path | **LATER** | `internal/cardtools/shops`. [Issue 44](https://github.com/malachithorne/openptcg/issues/134) |
| `smoke.ts` | Quick check of a running server | 44 lines, 2.4 KB | assert/strict | **STAYS** | Asks over HTTP, so it fits both versions |
| `start.ts` | Downloads cards when needed, then starts the server | 5 lines, 0.2 KB | `scripts/fetch-data`, `server` | **PORT** | `cmd/openptcg`: what the program does without a command |
| `sync-japanese.ts` | Writes the Japanese cards | 81 lines, 5.9 KB | `types`, `scripts/convert`, `scripts/folder`, `scripts/shops`, `scripts/tcgdex`; url | **LATER** | `cardtools sync-japanese`. [Issue 49](https://github.com/malachithorne/openptcg/issues/139) |
| `sync.ts` | Finds new English cards at TCGdex | 119 lines, 9.0 KB | `load`, `types`, `scripts/convert`, `scripts/folder`, `scripts/links`, `scripts/sets`, `scripts/shops`, `scripts/tcgdex`, `scripts/tcgplayer`; url | **LATER** | `cardtools sync`. [Issue 48](https://github.com/malachithorne/openptcg/issues/138) |
| `tcgdex.ts` | Reads TCGdex's card files without running them | 114 lines, 5.9 KB | fs, fs/promises, path, typescript | **LATER** | `internal/cardtools/tcgdex`. [Issue 42](https://github.com/malachithorne/openptcg/issues/132) |
| `tcgplayer.ts` | Reads cards from TCGplayer's list | 147 lines, 10.0 KB | `types`, `scripts/convert`, `scripts/sets`, `scripts/shops`, `scripts/tcgdex` | **LATER** | `internal/cardtools/tcgplayer`. [Issue 46](https://github.com/malachithorne/openptcg/issues/136) |
| `update.ts` | Runs the whole weekly card update | 34 lines, 1.7 KB | child_process, fs, fs/promises, path, url | **LATER** | `cardtools update`. [Issue 54](https://github.com/malachithorne/openptcg/issues/144) |
| `watch.ts` | The check from outside | 34 lines, 1.7 KB | - | **STAYS** | Asks over HTTP |

## load/: the load test

| File | What it does | Size | Depends on | What happens | Go package, or why |
|---|---|---|---|---|---|
| `crowd.js` | What the visitors of the load test ask for | 29 lines, 2.4 KB | - | **STAYS** | k6 reads it |
| `rush.js` | The load test | 78 lines, 5.3 KB | `load/crowd.js`; k6/http, k6, k6/data, k6/execution, k6/metrics | **STAYS** | Needs only an address |

## e2e/: tests from the outside

| File | What it does | Size | Depends on | What happens | Go package, or why |
|---|---|---|---|---|---|
| `cards.test.ts` (newer branch) | Search, sorting and fields of cards | 100 lines, 5.4 KB | `e2e/client`, `e2e/list`; assert/strict, test | **STAYS** | Over HTTP |
| `client.ts` | Asks the server under test | 54 lines, 2.8 KB | `e2e/contract`, `e2e/rules`; timers/promises | **STAYS** | Over HTTP |
| `contract.test.ts` | Every example, every card, no undescribed address | 59 lines, 3.8 KB | `e2e/client`, `e2e/contract`; assert/strict, test | **STAYS** | Over HTTP |
| `contract.ts` (newer branch) | Compares each answer with openapi.yaml | 134 lines, 8.7 KB | assert/strict, fs/promises, ajv/dist/2020.js, yaml | **STAYS** | Over HTTP |
| `health.test.ts` (newer branch) | /health | 25 lines, 1.2 KB | `e2e/client`; assert/strict, test | **STAYS** | Over HTTP |
| `http.test.ts` (main only) | Headers, errors, compression (main only) | 62 lines, 3.4 KB | `e2e/client`; assert/strict, test | **STAYS** | Replaced by rules.test.ts on the newer branch |
| `japanese.test.ts` (newer branch) | /ja | 31 lines, 2.1 KB | `e2e/client`, `e2e/list`; assert/strict, test | **STAYS** | Over HTTP |
| `journey.test.ts` | An app that downloads everything | 38 lines, 1.9 KB | `e2e/client`; assert/strict, test | **STAYS** | Over HTTP |
| `list.ts` (newer branch) | What every list has to do | 105 lines, 7.2 KB | `e2e/client`; assert/strict, test | **STAYS** | Over HTTP |
| `lists.test.ts` (newer branch) | Types, subtypes, supertypes, rarities | 37 lines, 2.3 KB | `e2e/client`; assert/strict, test | **STAYS** | Over HTTP |
| `prices.test.ts` (newer branch) | Prices, links to shops, past prices | 70 lines, 4.4 KB | `e2e/client`; assert/strict, test | **STAYS** | Over HTTP |
| `python_sdk.py` | The original API's own Python library | 31 lines, 1.3 KB | - | **STAYS** | Over HTTP |
| `rules.test.ts` (newer branch) | The rules for each address, and its speed | 68 lines, 4.1 KB | `e2e/client`, `e2e/contract`; assert/strict, test | **STAYS** | Over HTTP |
| `rules.ts` (newer branch) | Rules for all answers | 58 lines, 3.5 KB | `e2e/contract`; assert/strict | **STAYS** | Over HTTP |
| `search.test.ts` (main only) | Searches (main only) | 81 lines, 4.7 KB | `e2e/client`; assert/strict, test | **STAYS** | Replaced by cards.test.ts on the newer branch |
| `sets.test.ts` (newer branch) | Sets | 32 lines, 1.6 KB | `e2e/client`, `e2e/list`; assert/strict, test | **STAYS** | Over HTTP |
| `v1.test.ts` (newer branch) | /v1 | 69 lines, 4.5 KB | `e2e/client`; assert/strict, test | **STAYS** | Over HTTP |

## test/: tests of single parts and of a server in trouble

| File | What it does | Size | Depends on | What happens | Go package, or why |
|---|---|---|---|---|---|
| `answers.test.ts` | The store of finished answers | 67 lines, 3.1 KB | `answers`; assert/strict, test | **REWRITE** | Go test of `internal/answers` |
| `api.test.ts` | Searches, fields, prices on made-up cards | 162 lines, 12.3 KB | `app`, `prices`, `store`, `types`; assert/strict, test | **CHANGE** | Partly over HTTP, the rest as Go tests of `internal/api` and `internal/search` |
| `collect.test.ts` | The price job | 142 lines, 8.3 KB | `collect`, `history`; assert/strict, child_process, fs, fs/promises, os, path, test, url, util, worker_threads, zlib | **CHANGE** | Starts the job as a program, so it can start the Go one |
| `compat.test.ts` | Compares with the recorded answers of /v2 | 41 lines, 2.6 KB | `app`, `load`; assert/strict, fs/promises, test | **CHANGE** | Has to ask over HTTP. [Issue 03](https://github.com/malachithorne/openptcg/issues/93) |
| `contract.test.ts` (newer branch) | Tests the contract check itself | 124 lines, 9.9 KB | `e2e/contract`, `e2e/rules`, `scripts/contract`, `app`, `store`; assert/strict, fs/promises, test, yaml | **STAYS** | No server needed |
| `corrections.test.ts` | Explains a mistake in a correction in plain words | 75 lines, 4.8 KB | `load`, `store`, `types`; assert/strict, fs/promises, test | **LATER** | Becomes a Go test beside the tool. [Issue 53](https://github.com/malachithorne/openptcg/issues/143) |
| `data.test.ts` | The cards are right | 82 lines, 4.9 KB | `load`; assert/strict, test | **LATER** | Becomes a Go test beside the tool. [Issue 53](https://github.com/malachithorne/openptcg/issues/143) |
| `deploy.test.ts` | deploy.sh goes back when a release fails | 61 lines, 3.3 KB | assert/strict, child_process, fs/promises, os, path, test, url | **STAYS** | Tests a shell script |
| `downloads.test.ts` (newer branch) | The server when a shop misbehaves | 95 lines, 4.9 KB | `test/server`; assert/strict, fs/promises, path, test | **STAYS** | Judges both with SERVER_COMMAND |
| `fill-gaps.test.ts` | Missing facts | 46 lines, 4.4 KB | `types`, `test/project`; assert/strict, child_process, fs/promises, path, test | **LATER** | Becomes a Go test beside the tool. [Issue 50](https://github.com/malachithorne/openptcg/issues/140) |
| `fixtures/control.mjs` (newer branch) | Breaks the disk or the clock inside Node | 27 lines, 1.5 KB | fs, module | **GOES at the end** | Go tests do this with a made-up clock and disk |
| `fixtures/fake-shops.mjs` | Made-up shops | 29 lines, 2.2 KB | `test/fixtures/shops.mjs`; fs, path | **STAYS** | Also served over HTTP for other servers |
| `fixtures/original-api.json` | Answers recorded from the original API | 53 lines, 37.2 KB | - | **STAYS** | The most valuable file of all. The original closes on March 1 |
| `fixtures/original-v1.json` | The same for v1 | 11 lines, 3.6 KB | - | **STAYS** | The same |
| `fixtures/shops.mjs` (newer branch) | What the made-up shops answer, for both ways of using them | 20 lines, 1.6 KB | - | **STAYS** | Used by fake-shops.mjs and test/server.ts |
| `front.test.ts` | Caddy and Cloudflare's addresses | 149 lines, 8.9 KB | `scripts/front`; assert/strict, child_process, fs/promises, http, https, net, os, path, test | **STAYS** | Tests the web server's settings |
| `history-damage.test.ts` (newer branch) | Damaged and half-written history files | 53 lines, 3.0 KB | `history`, `test/server`; assert/strict, child_process, fs/promises, os, path, test | **REWRITE** | Go test of `internal/history` |
| `history.test.ts` | Days, months, cents, past prices | 105 lines, 6.8 KB | `app`, `history`, `load`; assert/strict, fs/promises, os, path, test, worker_threads | **REWRITE** | Go test of `internal/history` |
| `japanese.test.ts` | Japanese cards and searches | 201 lines, 16.8 KB | `scripts/convert`, `scripts/folder`, `scripts/sync-japanese`, `scripts/tcgdex`, `app`, `load`, `types`, `test/project`; assert/strict, child_process, fs/promises, os, path, test, url | **LATER** | The searches move to HTTP in [issue 04](https://github.com/malachithorne/openptcg/issues/94), the rest to Go in [issue 49](https://github.com/malachithorne/openptcg/issues/139) |
| `limiter.test.ts` (newer branch) | Limits over time, with a made-up clock | 47 lines, 2.1 KB | `limit`; assert/strict, test | **REWRITE** | Go test of `internal/limit` |
| `limits.test.ts` (newer branch) | Limits of a real server | 189 lines, 13.1 KB | `e2e/contract`, `test/server`; assert/strict, net, os, test | **STAYS** | Judges both with SERVER_COMMAND |
| `lookup.test.ts` | The word lists find what reading everything finds | 45 lines, 3.0 KB | `load`, `lookup`, `query`; assert/strict, test | **REWRITE** | Go test of `internal/search` |
| `mapping.test.ts` | Links to shops | 32 lines, 2.6 KB | `test/project`; assert/strict, child_process, fs/promises, path, test | **LATER** | Becomes a Go test beside the tool. [Issue 47](https://github.com/malachithorne/openptcg/issues/137) |
| `metrics.test.ts` | Numbers about use | 91 lines, 5.7 KB | `metrics`; assert/strict, fs/promises, os, path, test, url | **REWRITE** | Go test of `internal/metrics` |
| `oracle.test.ts` | Creating the server | 97 lines, 4.8 KB | assert/strict, child_process, fs/promises, os, path, test, url | **STAYS** | Tests a shell script |
| `prices.test.ts` (newer branch) | Bad downloads are refused | 22 lines, 1.4 KB | `collect`, `prices`, `test/server`; assert/strict, test | **REWRITE** | Go test of `internal/prices` |
| `project.ts` | A small copy of the project for tests | 18 lines, 0.9 KB | fs/promises, os, path, test, url | **LATER** | Goes with the tests that need it. [Issue 53](https://github.com/malachithorne/openptcg/issues/143) |
| `reliability.test.ts` (newer branch) | Disks, stops, crowds | 151 lines, 8.5 KB | `test/server`; assert/strict, fs/promises, net, os, path, test, timers/promises | **STAYS** | Judges both with SERVER_COMMAND |
| `server.test.ts` | Settings, connections, long addresses, ETag, gzip | 148 lines, 8.9 KB | `test/server`; assert/strict, fs/promises, net, path, test | **STAYS** | Judges both with SERVER_COMMAND (newer branch) |
| `server.ts` (newer branch) | Starts the server under test | 108 lines, 7.0 KB | `e2e/contract`, `e2e/rules`, `test/fixtures/shops.mjs`; child_process, fs, fs/promises, http, net, os, path, test, url | **STAYS** | Starts any server with SERVER_COMMAND |
| `settings.test.ts` (newer branch) | Mistakes in settings | 32 lines, 2.2 KB | `http`, `settings`; assert/strict, test | **REWRITE** | Go test of `internal/config` |
| `shops.test.ts` | The shops' lists | 16 lines, 0.8 KB | `scripts/shops`; assert/strict, fs/promises, os, path, test | **LATER** | Becomes a Go test beside the tool. [Issue 44](https://github.com/malachithorne/openptcg/issues/134) |
| `start.test.ts` | Downloading the cards at the start | 61 lines, 3.5 KB | `test/project`; assert/strict, child_process, fs/promises, http, net, path, test, util | **CHANGE** | Starts a program, so it can start the Go one |
| `sync.test.ts` | New cards | 107 lines, 8.1 KB | `scripts/convert`, `scripts/sync`, `scripts/tcgdex`, `load`, `types`, `test/project`; assert/strict, child_process, fs/promises, path, test | **LATER** | Becomes a Go test beside the tool. [Issue 48](https://github.com/malachithorne/openptcg/issues/138) |
| `tcgdex.test.ts` | Reading TCGdex | 13 lines, 0.8 KB | `scripts/tcgdex`; assert/strict, test | **LATER** | Becomes a Go test beside the tool. [Issue 42](https://github.com/malachithorne/openptcg/issues/132) |
| `tcgplayer.test.ts` | Reading TCGplayer's list | 83 lines, 6.6 KB | `scripts/sets`, `scripts/shops`, `scripts/tcgdex`, `scripts/tcgplayer`, `load`, `types`; assert/strict, test | **LATER** | Becomes a Go test beside the tool. [Issue 46](https://github.com/malachithorne/openptcg/issues/136) |
| `update.test.ts` | The weekly update | 25 lines, 1.2 KB | `test/project`; assert/strict, child_process, fs/promises, path, test | **LATER** | Becomes a Go test beside the tool. [Issue 54](https://github.com/malachithorne/openptcg/issues/144) |
| `v1.test.ts` | Compares with the recorded answers of /v1 | 58 lines, 3.7 KB | `app`, `load`, `types`; assert/strict, fs/promises, test | **CHANGE** | Has to ask over HTTP. [Issue 03](https://github.com/malachithorne/openptcg/issues/93) |
| `watch.test.ts` | The check from outside | 67 lines, 3.6 KB | assert/strict, child_process, fs/promises, http, net, os, path, test, url | **STAYS** | Tests a shell script |

## deploy/: how a version goes live

| File | What it does | Size | Depends on | What happens | Go package, or why |
|---|---|---|---|---|---|
| `README.md` | How a change goes live | 82 lines, 10.0 KB | - | **CHANGE** | Gets the Go image and the way back |
| `deploy.sh` | Puts a version live, goes back if it fails | 40 lines, 2.5 KB | - | **STAYS** | Knows only image tags. It runs the tests with Node, which stays |
| `monitoring/README.md` | How to turn on monitoring | 42 lines, 2.3 KB | - | **STAYS** | The same numbers keep the same names |
| `monitoring/apply.ts` | Puts the charts into Grafana | 130 lines, 10.1 KB | - | **STAYS** | The same numbers keep the same names |
| `monitoring/config.alloy` | Sends the numbers to Grafana | 44 lines, 1.4 KB | - | **STAYS** | The same port |
| `oracle/README.md` | How to make the free server | 79 lines, 5.1 KB | - | **CHANGE** | One paragraph about the trial copy |
| `oracle/create.sh` | Makes the free server | 70 lines, 5.3 KB | - | **STAYS** | Knows nothing about the language |
| `oracle/server.yaml` | What the server does at its first start | 203 lines, 9.0 KB | - | **CHANGE** | Gets the trial copy, switched off. [Issue 36](https://github.com/malachithorne/openptcg/issues/126) |
| `watch.sh` | Opens and closes an issue about the live API | 27 lines, 1.1 KB | - | **STAYS** | Asks over HTTP |

## Other files in the repository

Not asked for, but the move touches them.

| File | What happens |
|---|---|
| `corrections/`, `imported/`, `mapping/`, `extra/` | **Nothing.** Both versions read the same files. Contributors notice nothing |
| `rules/` (new) | Decisions that people edit: the Standard marks, later also single sets. Both versions read it |
| `Dockerfile` | Stays for the TypeScript version. `Dockerfile.go` comes next to it and takes its name at the end |
| `.github/workflows/ci.yml` | Gets Go jobs next to today's. Publishes a second image tag that ends in `-go` |
| `.github/workflows/release.yml` | Accepts a version that ends in `-go` |
| `.github/workflows/new-cards.yml` | Stays until [issue 54](https://github.com/malachithorne/openptcg/issues/144). Then it starts the Go tools |
| `.github/workflows/watch.yml` | Stays |
| `.github/dependabot.yml` | Also watches the Go libraries |
| `package.json` | Stays for the tests over HTTP and the helper programs. `npm start` starts the TypeScript server until it is removed |
| `docs/openapi.yaml`, `docs/search.md`, `docs/standards.md`, `docs/testing.md` | Stay. They describe answers, not code. Places that name a file in `src/` change at the end |
| `README.md`, `CONTRIBUTING.md`, `AGENTS.md` | Change at the switch. The rule "no runtime dependencies" becomes "only those in the list" |
| `test/fixtures/` recorded answers | Stay for ever |
