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
| **Security** | Can a visitor slow others down, get at files or fake an address? | `test/limits.test.ts`, `test/front.test.ts`, `e2e/list.ts` | as above |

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
