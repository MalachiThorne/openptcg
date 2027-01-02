# How this API is tested

Apps switch to this API by changing one address, so it has to answer exactly as promised, every time. The promise is written in [`openapi.yaml`](openapi.yaml): every address, parameter, status, header and field. We change that file first, and the tests hold the API to it.

```bash
npm ci           # once
npm run check    # everything GitHub checks that is possible on your computer
```

It takes a minute or two, says what it left out and why, and does not repeat what has already passed today. To run one part, name it: `npm run check -- e2e`.

## What each kind is for

| Kind | The question it answers | Where | Run it alone |
|---|---|---|---|
| **Contract** | Does every answer look as `openapi.yaml` says? Would this change break an app that works today? | `e2e/contract.ts`, `scripts/contract.ts` | `npm run contract` |
| **Rules for all answers** | Right content type, usable from web pages, kept by caches for 5 minutes and errors never, errors in one shape, honest limits, quick? | `e2e/rules.ts` | `npm run e2e` |
| **One suite for each resource** | Do search, sorting, pages and chosen fields work, and what happens with nonsense? | `e2e/cards.test.ts`, `sets`, `lists`, `prices`, `japanese`, `v1`, `health` | `npm run e2e` |
| **Journeys** | Can an app download everything and get a whole, matching collection? | `e2e/journey.test.ts` | `npm run e2e` |
| **Small parts** | Does one piece of the code do its job? Does it answer as the original API did? | `test/` | `npm test` |
| **Reliability** | What if a shop, the disk or a visitor misbehaves, or the server is stopped? | `test/reliability.test.ts`, `downloads`, `limits`, `server` | `node --test test/limits.test.ts` |
| **Endurance** | Do memory and open connections stop growing? | `scripts/endurance.ts` | `npm run endurance -- MINUTES=60` |
| **Load** | Do a million people in five minutes get their answers? | `load/` | `npm run load` ([needs](standards.md#speed-one-million-people-in-five-minutes)) |
| **The image** | Does what we publish work, also with the original API's own Python library? | `scripts/image.ts` | `npm run check -- docker` |
| **Faults on purpose** | Would the tests notice a mistake? | `scripts/faults.ts` | `npm run faults` |
| **Security** | Can a visitor slow others down, get at files or fake an address? | `test/limits.test.ts`, `limiter`, `front`, `e2e/list.ts` | as above |

The contract and the rules need no extra work. Every answer that a test receives goes through both.

## When they run

| | What |
|---|---|
| **Design** | Describe the new address or field in `openapi.yaml`, with an example. The tests ask for that example, so they fail until the code does it. |
| **While working** | Only the file you need, such as `node --test test/limits.test.ts`. |
| **Before a push** | `npm run check`. |
| **On GitHub** | The same parts from the same file, for every pull request, and the small load test. |
| **After a release** | A quick check, then all of `e2e/` against the live address. If it fails, the version before comes back. |
| **Live** | Every few minutes a check from outside. It opens an issue when the API is down or prices are old. |
| **Now and then** | `npm run faults` after larger changes to the tests. The full load test before a release that changes how requests are answered. |

## Add a test

**A new address** needs, at least:

1. Its description in `openapi.yaml`, with an example for a good answer and one for each parameter. An example says under `summary` what is asked. The values must be right; if they change from day to day, add `x-changes: true`.
2. A suite in `e2e/` for normal use, and for what goes wrong: an unknown ID, a parameter that makes no sense, something below it that does not exist. A list that can be searched gets most of this from one line: `behavesAsList('/v2/…', { known: '…', word: '…' })`.
3. At least two faults in `scripts/faults.ts`, which the new tests must notice.

Asking for something on purpose that is not described? Say so: `get('/v2/nothing', { undescribed: 'address' })`.

**A mistake you found** needs a test that fails because of it, before you fix it. Put it in the suite of its resource. If it happens only with other settings or a server in trouble, use `start()` from `test/server.ts`, which starts a real server for one test.

**A change that breaks apps** makes `npm run contract` fail. Nearly always the answer is to change something else. If it has to be, the message says which line to add to [`breaking-changes.txt`](breaking-changes.txt), and you add why.

Good tests here ask the real server and look at the answer. They never use the internet, and never wait for a fixed time when they can wait for something to happen.

## Judge a server in another language

The API will be rewritten in Go, and this version stays until the new one answers the same. These tests decide that. They use nothing from `src/`:

| What | How |
|---|---|
| Contract, rules, all resource suites, journeys | `npm run e2e -- http://localhost:3000`, for any server that runs |
| The same, and the server in trouble: `test/server.test.ts`, `downloads`, `limits`, `reliability` | `npm run judge -- "./openptcg"`, with the command that starts it |
| Endurance | `SERVER_COMMAND="./openptcg" npm run endurance` |
| Every byte of the answers, next to this version | Start both, then `npm run compare -- http://localhost:3001 http://localhost:3002`. The beginning of [`scripts/compare.ts`](../scripts/compare.ts) says with which settings, and what it cannot see |
| Every card, set and shop link that it loads, next to this version | `npm run compare -- cards`, without servers. Also part of `npm run check -- go` |
| Every card that a search finds, next to this version | Part of `npm run check -- go`, for some searches. `SEARCHES=all go test ./internal/search -run Node -v` asks all 74,000 in four minutes, and says how many found nothing |
| Would the comparison notice a mistake? | `npm run compare-mistakes`, after every change to `scripts/compare*.ts` |
| Load | `load/rush.js` with k6 only needs an address. `npm run load` still starts our own server |

Use Linux or a Mac: Windows cannot ask another program to stop politely, so two tests are left out there. `npm run judge -- "node src/server.ts"` judges our own server the same way, to check the tests.

To be judged, a server has to

- take the same settings from the environment as in the [README](../README.md#run-it), also `PORT=0` for any free port, and `TCGCSV_URL` and `CARDMARKET_URL`, where the tests put made-up shops;
- start with its own files in `PRICES_DIR`, and read a `prices.json` that is there;
- print these lines, which the tests wait for: `on port 1234`, `Metrics on port 1234`, `Prices updated`, `TCGplayer price refresh failed`, `Cardmarket price refresh failed`, `Price history is off … history.db`.

Eight tests look inside our Node server, to speed up its clock or break its files, and are left out: a history that cannot be saved, a full disk, a read-only disk (a real read-only folder is still tried on Linux and a Mac), a stop in the middle of saving, a shop that never answers, looking again every 6 hours, unread answers that count after the minute, and a 500 for a mistake of our own. The new server needs its own tests for these.

One thing to know about Go: its web server refuses an address with a broken `%`, such as `/v2/cards/%`, before any of our code sees it, with a plain text answer that web pages cannot read. Ours answers with the usual 400, and the tests ask for that.

### What only unit tests hold so far

These import `src/`, so they cannot judge another server. Before the switch, each has to move outside or be written again:

| Guarantee | Where |
|---|---|
| **The answers recorded from the original API**, for `/v2` and `/v1`. The most important to move: only the way of asking has to change, but the `/v2` ones leave out `imported/`, so their totals need that too | `compat`, `v1` |
| Dates and open ranges in all their forms, groups, and what counts as badly written | `api` |
| `select` several levels deep, and thousands of levels | `api` |
| Every search finds the same cards as reading all of them, and no search built to be slow is | `lookup` |
| Japanese words and marks: ハ, バ and パ are different letters | `japanese` |
| Cardmarket's broken trend, reverse holo prices only for cards that have one, a price that goes when the shop drops the product | `api`, `history` |
| A download that lost more than a tenth of the prices is refused | `prices` |
| History: days across months, cents, one day saved twice, two programs at once, damaged and half-written files | `history`, `history-damage`, `collect` |
| The data itself: Standard rotation, totals of sets, corrections win over scripts, no two cards with one product, picture fields always there | `data`, `corrections`, `sync`, `japanese` |
| Limits over time: the minute, an IPv6 network as one visitor, unread answers from minute to minute | `limiter` |
| Finished answers: how much memory they may take, and that none outlives its prices | `answers` |
| Settings with a typing mistake stop the start, `gzip;q=0` | `settings` |
| Numbers about use: visitors are never stored, rare searches are not kept | `metrics` |
| The scheduled price job | `collect` |

`scripts/faults.ts` changes TypeScript files, so the Go version needs a list of its own. The descriptions of the faults can stay.
