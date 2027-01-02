# What has to stay the same

Everything that somebody outside the code can depend on, where it is defined, which test holds it, and what is still missing. It describes the newest state: `main` at `4a88bdc` with the five small repairs on pull request #89 at `1122363`.

**Can it judge Go?** says whether the test can test a server in another language today.

- **yes**: it asks over HTTP. Run `npm run judge -- "./openptcg"`, or `npm run e2e -- <address>`.
- **no**: it calls the TypeScript code. Issues [03](https://github.com/malachithorne/openptcg/issues/93) and [04](https://github.com/malachithorne/openptcg/issues/94) move it, or a Go test takes its place.
- **partly**: some of it.

Every answer that an outside test gets also goes through `e2e/contract.ts` (is it as `docs/openapi.yaml` says?) and `e2e/rules.ts` (the rules for all answers).

**The short version:** the addresses are well covered. Four things are not, and come first: the recorded answers of the original API, the exact bytes of an answer, the exact order of sorted text, and the price job's files. Issues [03](https://github.com/malachithorne/openptcg/issues/93), [04](https://github.com/malachithorne/openptcg/issues/94), [05](https://github.com/malachithorne/openptcg/issues/95) and [09](https://github.com/malachithorne/openptcg/issues/99) close all but the last, which is [issue 29](https://github.com/malachithorne/openptcg/issues/119).

## Addresses

All take GET, HEAD and OPTIONS. Extra slashes, such as `/v2//cards/`, are ignored everywhere.

| Address | Answers | Defined in | Held by | Judge Go? | Missing |
|---|---|---|---|---|---|
| `/v2/cards` | 200, 304, 400, 429, 431 | `app.ts:83` | `e2e/cards`, `list`, `contract`, `journey`; `test/compat` | yes; compat **no** | Recorded answers over HTTP |
| `/v2/cards/{id}` | 200, 304, 400, 404, 429 | `app.ts:97` | the same | yes; compat **no** | Every card, byte by byte: [issue 05](https://github.com/malachithorne/openptcg/issues/95) |
| `/v2/cards/{id}/prices` | 200, 304, 400, 404, 429. 404 for every card without `HISTORY=on` | `app.ts:104` | `e2e/prices`; `test/history` | yes; history **no** | Days across months, over HTTP |
| `/v2/sets`, `/v2/sets/{id}` | as for cards | `app.ts:118` | `e2e/sets`, `list`; `test/compat` | yes; compat **no** | |
| `/v2/types`, `subtypes`, `supertypes`, `rarities` | 200, 304, 429 | `app.ts:119` | `e2e/lists` | yes | |
| `/ja/v2/…` for all of the above without prices | the same. 404 with `JAPANESE=off` | `app.ts:144` | `e2e/japanese`, `list`, `lists`; `test/japanese`, `server` | yes; japanese **partly** | ハ, バ and パ over HTTP |
| `/v1/cards`, `/v1/cards/{id}` | 200, 304, 404, 429 | `v1.ts:86` | `e2e/v1`; `test/v1` | yes; v1 **no** | Recorded answers over HTTP |
| `/v1/sets`, `/v1/sets/{code}` | the same | `v1.ts:93` | the same | the same | |
| `/v1/types`, `subtypes`, `supertypes` | 200, 304, 429. There is no `/v1/rarities`: 404 | `v1.ts:98` | `e2e/lists`, `v1` | yes | |
| `/prices/tcgplayer/{id}`, `/prices/cardmarket/{id}` | 302 to the shop, 404, 429 | `app.ts:146`, `prices.ts:126` | `e2e/prices` | yes | |
| `/health` | 200, never limited, never kept. `/health/x` is 404 | `app.ts:123` | `e2e/health` | yes | |
| anything else | 404 in our form | `app.ts:151` | `e2e/contract`, `rules` | yes | |
| `/metrics`, `/usage` on the second port | 200, other addresses an empty 404 | `server.ts:220` | `test/limits`, `test/metrics` | limits yes; metrics **no** | The names of all numbers over HTTP |

## Methods

| Method | Answer | Held by | Judge Go? | Missing |
|---|---|---|---|---|
| GET | the answer | all | yes | |
| HEAD | the same headers, `Content-Length` of the whole answer, no content | `test/server`, `e2e/rules` | yes | |
| OPTIONS | 204 for every address, also unknown ones. Never limited. Repeats the asked `Access-Control-Request-Headers`; 86,400 s | `e2e/rules`, `test/limits` | yes | |
| POST, PUT, PATCH, DELETE | 405 in our form, for every address | `e2e/rules` | yes | |
| TRACE, invented methods | 400 in our form | `test/server` (TRACE) | yes | An invented method |

## Parameters of `/v2` and `/ja/v2`

| Parameter | Rule | Held by | Judge Go? | Missing |
|---|---|---|---|---|
| `q` | The [search language](../../docs/search.md). Empty, `*` and `*:*` mean everything | `e2e/cards`, `list`; `test/api`, `lookup`, `compat` | partly | All forms of dates, open ranges, and what is badly written: only in `test/api` |
| `q`, 50 brackets deep | 400 beyond it | `test/api` | **no** | |
| `q` longer than `MAX_SEARCH_MS` | 400 | `test/limits` | yes | |
| `orderBy` | Up to 10 fields, `-` in front turns round. Missing values last, in both directions. Equal ones keep the usual order. `number` counts by its digits | `e2e/cards`, `list`; `test/api`, `compat` | partly | **Order of all names as ICU gives it**: [issue 09](https://github.com/malachithorne/openptcg/issues/99) |
| no `orderBy` | Cards by the digits of the number, then release date. Sets by release date | `e2e/cards`, `sets`, `compat` | yes; compat **no** | |
| `page` | Digits only, from 1. Empty means 1. 400 above 9,007,199,254,740,991 | `e2e/list` | yes | |
| `pageSize` | Digits only, from 1. More than 250 counts as 250 | `e2e/list` | yes | |
| `select` | Keys in the order of the question. Dots for inner fields. A whole field wins over its parts | `e2e/cards`, `list`; `test/api` | partly | [Odd cases](experiments/out/quirks.txt): `null` for each word of a list |
| `days` (past prices) | Digits only, from 1, usually 90, at most 3,660 | `e2e/prices` | yes | |
| unknown ones | ignored | `e2e/list` | yes | |
| repeated ones | the first counts | none | **no test** | [Issue 04](https://github.com/malachithorne/openptcg/issues/94) |
| broken escapes | In the path 400. In a parameter, `%zz` stays as it is | `test/server` (path) | partly | 300,000 addresses as a golden file: [issue 12](https://github.com/malachithorne/openptcg/issues/102) |

## Parameters of `/v1`

| Parameter | Rule | Held by | Judge Go? | Missing |
|---|---|---|---|---|
| `page`, `pageSize` | Whatever JavaScript's `Number` reads, without the part after the point. Nonsense counts as the first page or the usual size. At most 1,000. Usually 100 cards or 1,000 sets | `e2e/v1` | yes | `1e1` and `0x10` |
| 14 filters for the whole value: `id`, `code`, `setCode`, `number`, `supertype`, `subtype`, `rarity`, `nationalPokedexNumber`, `hp`, `retreatCost`, `convertedRetreatCost`, `ptcgoCode`, `standardLegal`, `expandedLegal` | The whole value, without case or accents | `e2e/v1`, `contract`; `test/v1` | partly | |
| All other fields | A part of the value is enough | the same | partly | |
| `contains`, `attackDamage`, `attackCost`, `attackName`, `attackText`, `abilityName`, `abilityText`, `abilityType`, `weaknesses`, `resistances` | Look inside | the same | partly | |
| `a\|b`, `a,b`, `gt`, `gte`, `lt`, `lte` | Either, both, compare | `e2e/v1` | yes | |
| repeated ones | all count | none | **no test** | [Issue 04](https://github.com/malachithorne/openptcg/issues/94) |
| an unknown filter | finds nothing | `e2e/v1` | yes | |

## Headers a visitor sends

| Header | Effect | Held by | Judge Go? | Missing |
|---|---|---|---|---|
| `Accept-Encoding` | gzip for answers above 1,024 bytes. `gzip;q=0` refuses it | `test/server` | partly: `q=0` only in `test/settings` | |
| `If-None-Match` | 304 for the same tag, with or without `W/`, in a list, or `*` | `test/server` | yes | |
| `X-Api-Key` and others | ignored | `e2e/rules` | yes | |
| The one in `CLIENT_IP_HEADER` | The **last** address in it is the visitor. A port behind it is removed | `test/limits`, `test/limiter` | partly | **The header sent twice.** Go's usual way would trust the visitor: [issue 20](https://github.com/malachithorne/openptcg/issues/110) |
| `X-Skip-Limit-Key` | No limit, `Cache-Control: no-store`, not counted | `test/limits` | yes | |
| `CDN-Loop` | No limit headers on good answers | `test/limits` | yes | |
| `Access-Control-Request-Headers` | repeated in the answer | `e2e/rules` | yes | |

## Headers in the answer

| Header | Rule | Held by | Judge Go? |
|---|---|---|---|
| `Content-Type` | `application/json; charset=utf-8` whenever there is content | `e2e/rules` | yes |
| `X-Content-Type-Options` | `nosniff` whenever there is content | `e2e/rules` | yes |
| `Access-Control-Allow-Origin` | `*`, always, also on 400, 431 and 500 | `e2e/rules`, `test/server` | yes |
| `Access-Control-Expose-Headers` | Names the limit headers, `Retry-After` and v1's numbers, when they are there | `e2e/rules` | yes |
| `Cache-Control` | `public, max-age=300` on 200 and 304; `no-store` on errors and `/health` | `e2e/rules` | yes |
| `ETag` | `W/"` + SHA-1 of the uncompressed answer, in base64url, 27 characters. Only on 200 and 304, not `/health` | `e2e/rules` (form) | the form yes; **the value: [issue 05](https://github.com/malachithorne/openptcg/issues/95)** |
| `Vary` | `Accept-Encoding` | `e2e/rules` | yes |
| `Content-Encoding`, `Content-Length` | The length of what is sent. Never sent in pieces | `test/server`, k6 | yes |
| `RateLimit-Limit`, `-Remaining`, `-Reset` | All three or none | `e2e/rules`, `test/limits` | yes |
| `Retry-After` | on 429, 1 to 60 | `e2e/rules` | yes |
| `Page-Size`, `Count`, `Total-Count` | v1 lists | `e2e/v1` | yes |
| `Location` | on 302 | `e2e/prices` | yes |

## Statuses and their texts

Errors of `/v2` look like `{"error":{"message":"…","code":404}}`. Errors 404 of `/v1` look like `{"status":404,"error":"Not Found"}`. The seven messages are in `app.ts:9`.

| Status | When | Held by | Judge Go? |
|---|---|---|---|
| 200, 302, 304 | see above | | yes |
| 204 | OPTIONS | `e2e/rules` | yes |
| 400 | Nonsense in a parameter, a path that cannot be read, something that is not HTTP | `e2e/list`, `test/server` | yes |
| 404, 405 | see above | `e2e/rules` | yes |
| 408 | The headers took over a minute | none | **no test.** Go closes the connection instead. Accepted: [decision 4](decisions.md#4-limits-and-timeouts-of-gos-web-server) |
| 429 | Over a limit | `test/limits` | yes |
| 431 | More than 16 KB | `test/server` | yes |
| 500 | Our own mistake. Goes to the log | `test/server` | **no.** In Go: `TestAPanicHarmsNobodyElse` in `internal/server` |

The text of a message may be read by people, so it stays word for word. [Issue 05](https://github.com/malachithorne/openptcg/issues/95) compares it.

## Settings

Spaces around a value are ignored, apart from `CLIENT_IP_HEADER`, `PRICES_DIR` and `VERSION`, which are taken as they are. Empty means the usual value. A mistake stops the start, and the log names the setting. With several mistakes it names the first one in the order of `config.Load`. Only Go also names `PORT` and `METRICS_PORT` when they are above 65535: today that stops the start as well, after the cards are loaded and without the name.

| Setting | Usual value | Allowed | Defined in | Held by | Judge Go? | Missing |
|---|---|---|---|---|---|---|
| `PORT` | 3000 | digits. 0 means any free one | `server.ts:21` | `test/server` | yes | |
| `PUBLIC_URL` | `http://localhost:PORT` | a full address. `/` at the end is removed | `server.ts:22` | `test/server`, `api` | yes | |
| `IMAGE_SOURCE` | `original` | `original`, `tcgdex` | `server.ts:23` | `test/corrections` | **no** | One card over HTTP with `tcgdex` |
| `PRICES` | `on` | `on`, `off` | `server.ts:24` | `test/downloads` | yes | |
| `HISTORY` | `off` | `on`, `off` | `server.ts:25` | `test/reliability`, `e2e/prices` | yes | |
| `JAPANESE` | `on` | `on`, `off` | `server.ts:26` | `test/server` | yes | |
| `PRICES_DIR` | `data` | a folder | `settings.ts:41` | all | yes | |
| `RATE_LIMIT` | 0 | digits | `server.ts:68` | `test/limits` | yes | |
| `MAX_VISITOR_MS` | 5000 | digits | `server.ts:68` | `test/limits` | yes | |
| `MAX_STALL_MS` | 120000 | digits | `server.ts:211` | `test/server`, `limits` | yes | A slow visitor who keeps reading |
| `MAX_SEARCH_MS` | 1000 | digits. 0 means no limit | `query.ts:9` | `test/limits` | yes | |
| `ANSWER_MEMORY_MB` | 64 | digits | `server.ts:108` | `test/answers`, and in Go `internal/server/kept_test.go` | **no** | |
| `CLIENT_IP_HEADER` | none | a header's name | `server.ts:73` | `test/limits` | yes | |
| `SKIP_LIMIT_KEY` | none | at least 32 characters. The log never shows it | `server.ts:69` | `test/limits`, `server` | yes | |
| `METRICS_PORT` | none | digits | `server.ts:27` | `test/limits` | yes | |
| `METRICS_HOST` | `127.0.0.1` | an address | `server.ts:28` | `test/limits` | yes | |
| `TCGCSV_URL`, `CARDMARKET_URL` | the shops | a full address | `prices.ts` (newer branch) | the tests use them | yes | |
| `VERSION` | `dev` | any text. Shown in `/health` | `app.ts:128` | `scripts/smoke` | yes | |
| `DATA_SOURCE`, `DATA_COMMIT` | GitHub, a fixed version | an address, a commit | `fetch-data.ts:9` | `test/start` | **no** | The test starts Node by name |
| `ARCHIVE_DIR`, `SEVEN_ZIP` | `data/archive`, where 7-Zip usually is | | `backfill-prices.ts` | `test/collect` | **no** | The same |
| `NODE_OPTIONS`, `NODE_*` | | | Node itself | | | Without effect in Go. Nothing of ours sets them |

Used by helpers only, and not touched: `API_URL`, `DEPLOY_HOOK_URL`, `IMAGE`, `WAIT`, `OWNER`, `PAUSE`, `GRAFANA_URL`, `GRAFANA_TOKEN`, `GRAFANA_SOURCE`, `ALERT_EMAIL`, `ALERTS_PAUSED`, `K6`, `CADDY`, `SERVER_COMMAND`, `E2E_URL`.

## Saved files

Everything is in `PRICES_DIR`, apart from the cards. Files are written next to their place first and then renamed, so that a stop never leaves half a file.

| File | Form | Who writes | Held by | Judge Go? | Missing |
|---|---|---|---|---|---|
| `prices.json` | `{"tcgplayer":{"updatedAt":"2026/12/30","products":{"<number>":{"holofoil":{"low","mid","high","market","directLow"}}}},"cardmarket":{"updatedAt","products":{"<number>":{the shop's whole row}}}}`. A damaged half is ignored, the other used | server, price job | `test/downloads`, `reliability` | reading yes | **Go writes it, TypeScript reads it**: [issue 24](https://github.com/malachithorne/openptcg/issues/114) |
| `history.db` | SQLite in WAL mode. `price(product, shop, kind, month, cents)`: one row for a product's month, 31 numbers of 4 bytes, smallest byte first, in cents, 0 for none. `shop` 0 is TCGplayer, 1 Cardmarket. `month` is 202612. `saved(shop, date)` and `lost(shop, date)` | server, price job, backfill | `test/history`, `history-damage`, `collect` | **no** | Both versions on one file: tried, and a test in [issue 26](https://github.com/malachithorne/openptcg/issues/116) |
| `history.db-wal`, `-shm` | SQLite's own | SQLite | | | Copy all three, or stop the server first |
| `usage/2026-12-30.json` | One day's numbers, indented by one space, with `speed` added | server | `test/metrics` | **no** | Go continues a day that TypeScript began: [issue 27](https://github.com/malachithorne/openptcg/issues/117) |
| `cardmarket/2026-12-30.json.gz` | The shop's whole file. A fuller one is never replaced | price job | `test/collect` | **no** | [Issue 29](https://github.com/malachithorne/openptcg/issues/119) |
| `*.tmp` | Left over after a sudden stop. Ignored | | `test/reliability` | | |
| `data/base.json` | `{"commit","sets","cards":{"<set>":[…]}}` | start, `npm run data` | `test/start` | **no** | [Issue 28](https://github.com/malachithorne/openptcg/issues/118) |
| `data/archive/prices-….7z` | tcgcsv.com's archives | backfill | `test/collect` | **no** | Never downloaded twice |

## Files that people and scripts write

| Folder | Written by | Read by | Changes |
|---|---|---|---|
| `corrections/*.json` | people, in the browser | both versions, the card tools | none. Mistakes are explained in plain words, by `test/corrections` today and by `cardtools check` after [issue 53](https://github.com/malachithorne/openptcg/issues/143) |
| `imported/`, `mapping/` | the weekly card tools, in Go after [issue 54](https://github.com/malachithorne/openptcg/issues/144) | both versions | none. The Go tools write the same bytes |
| `rules/standard.json` (new) | people, once a year | both versions | The Standard marks move here from the code: [issue 11](https://github.com/malachithorne/openptcg/issues/101) |
| `rules/sets.json` (new) | people, for a set that needs a decision | the card tools, in both languages | Moves here from the code: [issue 43](https://github.com/malachithorne/openptcg/issues/133) |
| `extra/recovered.json` | by hand, once | both versions | none |

## Programs around it

| Who | Depends on | Judge Go? |
|---|---|---|
| The original's Python library (`e2e/python_sdk.py`) | The shape of `/v2`, pictures always there | yes |
| `deploy/deploy.sh`, `scripts/smoke.ts` | `/health` with `version`, `cards` | yes |
| `scripts/watch.ts` | `/health` with `prices.*.stale` | yes |
| Grafana's charts | The names and labels of 14 numbers at `/metrics` | **no test over HTTP**: [issue 27](https://github.com/malachithorne/openptcg/issues/117) |
| Caddy | `X-Forwarded-For`, port 3000, `idle` connections | yes, `npm run load -- --https` |
| A price job that somebody runs outside the server | Its own copy of the version it was installed from. **Not touched by any of this** | not needed |
| Docker users | Folders `/app/data` and `/app/prices`, user number 1000, port 3000, image name | `scripts/image.ts`, after [issue 31](https://github.com/malachithorne/openptcg/issues/121) |
