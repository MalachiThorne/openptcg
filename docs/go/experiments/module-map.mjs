// Writes module-map.md. Sizes and imports come from git; purpose and destination are written below. Stops when a file is missing or too many.
// Usage: node module-map.mjs <repository> <output file>      It only reads the repository.
import { execFileSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'
const [repo, out] = process.argv.slice(2), MAIN = '4a88bdc', NEXT = '1122363'
const git = (...a) => execFileSync('git', ['-C', repo, ...a], { encoding: 'utf8', maxBuffer: 1 << 27 })
const DIRS = ['src', 'scripts', 'load', 'e2e', 'test', 'deploy']
const list = (rev) => git('ls-tree', '-r', '--name-only', rev, '--', ...DIRS).trim().split('\n')
const main = new Set(list(MAIN)), next = new Set(list(NEXT)), all = [...new Set([...main, ...next])].sort()
// file | what it does | where it goes | package or reason
const ROWS = `
src/types.ts|The shape of a card, a set, a price and a correction|PORT and KEEP|\`internal/cards\`. The TypeScript copy stays until the card tools are in Go
src/settings.ts|Reads the settings and refuses mistakes|PORT|\`internal/config\`, one struct read once at the start
src/load.ts|Reads the card files, the links and the corrections|PORT and KEEP|\`internal/cards\`. The TypeScript copy stays until the card tools are in Go
src/legality.ts|Which cards are Standard; sets made for play at home|PORT and KEEP|\`internal/cards\`. The list of marks moves to \`rules/standard.json\`, which both read
src/store.ts|Puts cards, sets and corrections together; order of fields; order of text|PORT and KEEP|\`internal/cards\`; ordering goes to \`internal/text\`
src/query.ts|The search language: reading, folding, words, wildcards, ranges, time limit|PORT|\`internal/search\`; folding and words go to \`internal/text\`. Folding also stays for the card tools
src/lookup.ts|Word lists, so that a search does not read every card|PORT|\`internal/search\`
src/app.ts|The addresses of /v2, /ja and /health; sorting, pages, chosen fields; all error answers|PORT|\`internal/api\`; sorting goes to \`internal/search\`
src/v1.ts|The older /v1 shapes and filters|PORT|\`internal/api\`
src/http.ts|ETag, If-None-Match, who accepts gzip|PORT|\`internal/server\`
src/answers.ts|Keeps finished answers within a fixed memory; makes each only once at a time|PORT|\`internal/answers\`
src/limit.ts|Requests, server time and unread answers for each visitor|PORT|\`internal/limit\`
src/server.ts|The running program: connections, limits, compression, price refresh, polite stop|PORT|\`internal/server\` and \`cmd/openptcg\`
src/prices.ts|Downloads from both shops, refuses bad files, puts prices on cards|PORT|\`internal/prices\`. \`priceType\` and the pause also stay for the card tools
src/collect.ts|Saves prices.json whole or not at all; when to look again; missed days|PORT|\`internal/prices\`
src/history.ts|history.db: one price for each product and day|PORT|\`internal/history\`
src/metrics.ts|Numbers about use, a file for each day, Prometheus text|PORT|\`internal/metrics\`
scripts/start.ts|Downloads cards when needed, then starts the server|PORT|\`cmd/openptcg\`: what the program does without a command
scripts/fetch-data.ts|Downloads the source cards at a fixed version|PORT and KEEP|\`internal/carddata\`, \`openptcg fetch-data\`. Kept while the card tools need base.json
scripts/collect-prices.ts|The price job without a server|PORT|\`openptcg collect-prices\`
scripts/backfill-prices.ts|Past TCGplayer prices from tcgcsv.com's archive|PORT, last|\`openptcg backfill-prices\`. Used once, so nothing waits for it
scripts/update.ts|Runs the whole weekly card update|LATER|\`cardtools update\`. [Issue 54](issues/54-the-weekly-update-runs-in-go.md)
scripts/sync.ts|Finds new English cards at TCGdex|LATER|\`cardtools sync\`. [Issue 48](issues/48-card-tool-new-english-cards.md)
scripts/sync-japanese.ts|Writes the Japanese cards|LATER|\`cardtools sync-japanese\`. [Issue 49](issues/49-card-tool-japanese-cards.md)
scripts/tcgdex.ts|Reads TCGdex's card files without running them|LATER|\`internal/cardtools/tcgdex\`. [Issue 42](issues/42-read-tcgdex-s-card-files-which-are-written-in-typescript.md)
scripts/convert.ts|TCGdex's card form to ours|LATER|\`internal/cardtools/convert\`. [Issue 45](issues/45-turn-tcgdex-s-cards-into-ours.md)
scripts/sets.ts|Decisions about single sets|LATER|\`rules/sets.json\`, a file that people edit, and \`internal/cardtools/rules\`. [Issue 43](issues/43-decisions-about-single-sets-in-a-file-that-anybody-can-edit.md)
scripts/shops.ts|The shops' product lists|LATER|\`internal/cardtools/shops\`. [Issue 44](issues/44-the-shops-product-lists-and-writing-card-files-safely.md)
scripts/match.ts|Decides which shop product a card is|LATER|\`internal/cardtools/match\`. [Issue 47](issues/47-card-tool-links-to-the-shops.md)
scripts/links.ts|Product numbers from a TCGdex card|LATER|\`internal/cardtools/match\`. [Issue 47](issues/47-card-tool-links-to-the-shops.md)
scripts/build-mapping.ts|Writes mapping/links.json|LATER|\`cardtools mapping\`. [Issue 47](issues/47-card-tool-links-to-the-shops.md)
scripts/fill-gaps.ts|Writes mapping/facts.json|LATER|\`cardtools fill-gaps\`. [Issue 50](issues/50-card-tool-missing-facts.md)
scripts/tcgplayer.ts|Reads cards from TCGplayer's list|LATER|\`internal/cardtools/tcgplayer\`. [Issue 46](issues/46-read-cards-from-tcgplayer-s-list.md)
scripts/pictures.ts|Looks for broken pictures, writes mapping/pictures.json|LATER|\`cardtools pictures\`. [Issue 51](issues/51-card-tool-pictures.md)
scripts/coverage.ts|Lists what we lack|LATER|\`cardtools coverage\`. [Issue 52](issues/52-card-tool-what-we-lack.md)
scripts/folder.ts|Writes card files safely|LATER|\`internal/cardtools/folder\`. [Issue 44](issues/44-the-shops-product-lists-and-writing-card-files-safely.md)
scripts/smoke.ts|Quick check of a running server|STAYS|Asks over HTTP, so it fits both versions
scripts/watch.ts|The check from outside|STAYS|Asks over HTTP
scripts/e2e.ts|Runs the end-to-end tests|STAYS|Judges both versions with SERVER_COMMAND
scripts/load.ts|Starts a server and the rush|CHANGE|Has to start any server. Today it always starts src/server.ts
scripts/front.ts|Caddy as on the real server, for tests|STAYS|Only knows an address
scripts/check.ts|Everything GitHub checks, on your computer|CHANGE|Gets the Go parts
scripts/contract.ts|Would a change to openapi.yaml break an app?|STAYS|Reads only the description
scripts/endurance.ts|Do memory and connections stop growing?|STAYS|Takes SERVER_COMMAND
scripts/faults.ts|Puts faults into the code to test the tests|CHANGE|Gets a list of faults for the Go files; the descriptions stay
scripts/image.ts|Checks the Docker image|CHANGE|Takes the name of a Dockerfile
scripts/judge.ts|Runs all outside tests against another server|STAYS|This is the judge of the port
load/crowd.js|What the visitors of the load test ask for|STAYS|k6 reads it
load/rush.js|The load test|STAYS|Needs only an address
e2e/client.ts|Asks the server under test|STAYS|Over HTTP
e2e/contract.ts|Compares each answer with openapi.yaml|STAYS|Over HTTP
e2e/contract.test.ts|Every example, every card, no undescribed address|STAYS|Over HTTP
e2e/http.test.ts|Headers, errors, compression (main only)|STAYS|Replaced by rules.test.ts on the newer branch
e2e/search.test.ts|Searches (main only)|STAYS|Replaced by cards.test.ts on the newer branch
e2e/journey.test.ts|An app that downloads everything|STAYS|Over HTTP
e2e/cards.test.ts|Search, sorting and fields of cards|STAYS|Over HTTP
e2e/health.test.ts|/health|STAYS|Over HTTP
e2e/japanese.test.ts|/ja|STAYS|Over HTTP
e2e/list.ts|What every list has to do|STAYS|Over HTTP
e2e/lists.test.ts|Types, subtypes, supertypes, rarities|STAYS|Over HTTP
e2e/prices.test.ts|Prices, links to shops, past prices|STAYS|Over HTTP
e2e/rules.ts|Rules for all answers|STAYS|Over HTTP
e2e/rules.test.ts|The rules for each address, and its speed|STAYS|Over HTTP
e2e/sets.test.ts|Sets|STAYS|Over HTTP
e2e/v1.test.ts|/v1|STAYS|Over HTTP
e2e/python_sdk.py|The original API's own Python library|STAYS|Over HTTP
test/project.ts|A small copy of the project for tests|LATER|Goes with the tests that need it. [Issue 53](issues/53-check-corrections-and-cards-in-plain-words.md)
test/server.ts|Starts the server under test|STAYS|Starts any server with SERVER_COMMAND
test/fixtures/fake-shops.mjs|Made-up shops|STAYS|Also served over HTTP for other servers
test/fixtures/shops.mjs|What the made-up shops answer, for both ways of using them|STAYS|Used by fake-shops.mjs and test/server.ts
test/fixtures/control.mjs|Breaks the disk or the clock inside Node|GOES at the end|Go tests do this with a made-up clock and disk
test/fixtures/original-api.json|Answers recorded from the original API|STAYS|The most valuable file of all. The original closes on March 1
test/fixtures/original-v1.json|The same for v1|STAYS|The same
test/compat.test.ts|Compares with the recorded answers of /v2|CHANGE|Has to ask over HTTP. [Issue 03](issues/03-let-the-recorded-answers-of-the-original-api-judge-any-serve.md)
test/v1.test.ts|Compares with the recorded answers of /v1|CHANGE|Has to ask over HTTP. [Issue 03](issues/03-let-the-recorded-answers-of-the-original-api-judge-any-serve.md)
test/api.test.ts|Searches, fields, prices on made-up cards|CHANGE|Partly over HTTP, the rest as Go tests of \`internal/api\` and \`internal/search\`
test/lookup.test.ts|The word lists find what reading everything finds|REWRITE|Go test of \`internal/search\`
test/answers.test.ts|The store of finished answers|REWRITE|Go test of \`internal/answers\`
test/limiter.test.ts|Limits over time, with a made-up clock|REWRITE|Go test of \`internal/limit\`
test/settings.test.ts|Mistakes in settings|REWRITE|Go test of \`internal/config\`
test/metrics.test.ts|Numbers about use|REWRITE|Go test of \`internal/metrics\`
test/prices.test.ts|Bad downloads are refused|REWRITE|Go test of \`internal/prices\`
test/history.test.ts|Days, months, cents, past prices|REWRITE|Go test of \`internal/history\`
test/history-damage.test.ts|Damaged and half-written history files|REWRITE|Go test of \`internal/history\`
test/collect.test.ts|The price job|CHANGE|Starts the job as a program, so it can start the Go one
test/start.test.ts|Downloading the cards at the start|CHANGE|Starts a program, so it can start the Go one
test/server.test.ts|Settings, connections, long addresses, ETag, gzip|STAYS|Judges both with SERVER_COMMAND (newer branch)
test/downloads.test.ts|The server when a shop misbehaves|STAYS|Judges both with SERVER_COMMAND
test/limits.test.ts|Limits of a real server|STAYS|Judges both with SERVER_COMMAND
test/reliability.test.ts|Disks, stops, crowds|STAYS|Judges both with SERVER_COMMAND
test/contract.test.ts|Tests the contract check itself|STAYS|No server needed
test/data.test.ts|The cards are right|LATER|Becomes a Go test beside the tool. [Issue 53](issues/53-check-corrections-and-cards-in-plain-words.md)
test/corrections.test.ts|Explains a mistake in a correction in plain words|LATER|Becomes a Go test beside the tool. [Issue 53](issues/53-check-corrections-and-cards-in-plain-words.md)
test/japanese.test.ts|Japanese cards and searches|LATER|The searches move to HTTP in [issue 04](issues/04-ask-over-http-what-only-unit-tests-know-so-far.md), the rest to Go in [issue 49](issues/49-card-tool-japanese-cards.md)
test/sync.test.ts|New cards|LATER|Becomes a Go test beside the tool. [Issue 48](issues/48-card-tool-new-english-cards.md)
test/tcgdex.test.ts|Reading TCGdex|LATER|Becomes a Go test beside the tool. [Issue 42](issues/42-read-tcgdex-s-card-files-which-are-written-in-typescript.md)
test/tcgplayer.test.ts|Reading TCGplayer's list|LATER|Becomes a Go test beside the tool. [Issue 46](issues/46-read-cards-from-tcgplayer-s-list.md)
test/shops.test.ts|The shops' lists|LATER|Becomes a Go test beside the tool. [Issue 44](issues/44-the-shops-product-lists-and-writing-card-files-safely.md)
test/mapping.test.ts|Links to shops|LATER|Becomes a Go test beside the tool. [Issue 47](issues/47-card-tool-links-to-the-shops.md)
test/fill-gaps.test.ts|Missing facts|LATER|Becomes a Go test beside the tool. [Issue 50](issues/50-card-tool-missing-facts.md)
test/update.test.ts|The weekly update|LATER|Becomes a Go test beside the tool. [Issue 54](issues/54-the-weekly-update-runs-in-go.md)
test/deploy.test.ts|deploy.sh goes back when a release fails|STAYS|Tests a shell script
test/watch.test.ts|The check from outside|STAYS|Tests a shell script
test/oracle.test.ts|Creating the server|STAYS|Tests a shell script
test/front.test.ts|Caddy and Cloudflare's addresses|STAYS|Tests the web server's settings
deploy/README.md|How a change goes live|CHANGE|Gets the Go image and the way back
deploy/deploy.sh|Puts a version live, goes back if it fails|STAYS|Knows only image tags. It runs the tests with Node, which stays
deploy/watch.sh|Opens and closes an issue about the live API|STAYS|Asks over HTTP
deploy/monitoring/README.md|How to turn on monitoring|STAYS|The same numbers keep the same names
deploy/monitoring/apply.ts|Puts the charts into Grafana|STAYS|The same numbers keep the same names
deploy/monitoring/config.alloy|Sends the numbers to Grafana|STAYS|The same port
deploy/oracle/README.md|How to make the free server|CHANGE|One paragraph about the trial copy
deploy/oracle/create.sh|Makes the free server|STAYS|Knows nothing about the language
deploy/oracle/server.yaml|What the server does at its first start|CHANGE|Gets the trial copy, switched off. [Issue 36](issues/36-the-trial-copy-on-the-server.md)`.trim().split('\n').map((l) => l.split('|'))
const known = new Map(ROWS.map((r) => [r[0], r]))
const missing = all.filter((f) => !known.has(f)), extra = [...known.keys()].filter((f) => !all.includes(f))
if (missing.length || extra.length) { console.error('Not in the map:', missing, 'Not in git:', extra); process.exit(1) }
const facts = (f) => {
  const rev = next.has(f) ? NEXT : MAIN, text = git('show', `${rev}:${f}`)
  const inside = [...new Set([...text.matchAll(/(?:from|import\()\s*'(\.[^']+)'/g)].map((m) => new URL(m[1], 'file:///' + f).pathname.slice(1)))]
  const outside = [...new Set([...text.matchAll(/from '([^.'][^']*)'/g)].map((m) => m[1].replace(/^node:/, '')))]
  return { lines: text.split('\n').length - 1, bytes: Buffer.byteLength(text), inside, outside, where: !main.has(f) ? 'newer branch' : !next.has(f) ? 'main only' : '' }
}
const short = (xs) => xs.map((x) => `\`${x.replace(/^(src|scripts)\//, (m, d) => (d === 'src' ? '' : m)).replace(/\.ts$/, '')}\``).join(', ')
const count = {}, total = {}
const TITLES = { src: 'src/: the server', scripts: 'scripts/: programs that people and GitHub run', load: 'load/: the load test', e2e: 'e2e/: tests from the outside', test: 'test/: tests of single parts and of a server in trouble', deploy: 'deploy/: how a version goes live' }
let body = ''
for (const dir of DIRS) {
  body += `\n## ${TITLES[dir]}\n\n| File | What it does | Size | Depends on | What happens | Go package, or why |\n|---|---|---|---|---|---|\n`
  for (const f of all.filter((x) => x.startsWith(dir + '/'))) {
    const [, what, fate, why] = known.get(f), x = facts(f), key = fate.split(/[ ,]/)[0]
    count[key] = (count[key] ?? 0) + 1; total[key] = (total[key] ?? 0) + x.lines
    const needs = [x.inside.length && short(x.inside), x.outside.length && x.outside.join(', ')].filter(Boolean).join('; ') || '-'
    body += `| \`${f.slice(dir.length + 1)}\`${x.where ? ` (${x.where})` : ''} | ${what} | ${x.lines} lines, ${(x.bytes / 1024).toFixed(1)} KB | ${needs} | **${fate}** | ${why} |\n`
  }
}
const src = all.filter((f) => f.startsWith('src/')).reduce((n, f) => n + facts(f).lines, 0)
writeFileSync(out, `# Module by module

Every file in \`src/\`, \`scripts/\`, \`load/\`, \`e2e/\`, \`test/\` and \`deploy/\`: ${all.length} files. The list is the one of \`main\` (${MAIN}) together with the newer tests on pull request #89 (${NEXT}), where sizes are taken from. [\`experiments/module-map.mjs\`](experiments/module-map.mjs) writes this page and stops when a file in git is missing here or the other way round.

**In one sentence:** the ${src} lines in \`src/\` and four scripts become Go, the tools that prepare card data follow after the switch, and the tests that ask over HTTP stay, because they do not care which language answers.

| What happens | Files | Lines | Meaning |
|---|---|---|---|
| PORT | ${count.PORT} | ${total.PORT} | Becomes Go. Those marked "and KEEP" also stay in TypeScript until the card tools have moved |
| LATER | ${count.LATER} | ${total.LATER} | Becomes Go in phase 7, after the switch: the card tools and their tests |
| REWRITE | ${count.REWRITE} | ${total.REWRITE} | A test of one part. Written again in Go next to that part |
| CHANGE | ${count.CHANGE} | ${total.CHANGE} | Stays, with a small change so that it fits both versions |
| STAYS | ${count.STAYS} | ${total.STAYS} | Nothing changes |
| GOES | ${count.GOES} | ${total.GOES} | Not needed once the TypeScript server is removed |

"Depends on" names files of this project first (without \`src/\` in front), then what comes from Node or a package.
${body}
## Other files in the repository

Not asked for, but the move touches them.

| File | What happens |
|---|---|
| \`corrections/\`, \`imported/\`, \`mapping/\`, \`extra/\` | **Nothing.** Both versions read the same files. Contributors notice nothing |
| \`rules/\` (new) | Decisions that people edit: the Standard marks, later also single sets. Both versions read it |
| \`Dockerfile\` | Stays for the TypeScript version. \`Dockerfile.go\` comes next to it and takes its name at the end |
| \`.github/workflows/ci.yml\` | Gets Go jobs next to today's. Publishes a second image tag that ends in \`-go\` |
| \`.github/workflows/release.yml\` | Accepts a version that ends in \`-go\` |
| \`.github/workflows/new-cards.yml\` | Stays until [issue 54](issues/54-the-weekly-update-runs-in-go.md). Then it starts the Go tools |
| \`.github/workflows/watch.yml\` | Stays |
| \`.github/dependabot.yml\` | Also watches the Go libraries |
| \`package.json\` | Stays for the tests over HTTP and the helper programs. \`npm start\` starts the TypeScript server until it is removed |
| \`docs/openapi.yaml\`, \`docs/search.md\`, \`docs/standards.md\`, \`docs/testing.md\` | Stay. They describe answers, not code. Places that name a file in \`src/\` change at the end |
| \`README.md\`, \`CONTRIBUTING.md\`, \`AGENTS.md\` | Change at the switch. The rule "no runtime dependencies" becomes "only those in the list" |
| \`test/fixtures/\` recorded answers | Stay for ever |
`)
console.log(all.length, 'files, none missing', count, total)
