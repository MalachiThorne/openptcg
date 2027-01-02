# openptcg

A drop-in replacement for the Pokémon TCG API (`api.pokemontcg.io`), which is scheduled to go offline on March 1, 2027.

Change the web address your app calls and keep everything else: the same card IDs, the same search language, the same response shape, and current prices. No API key is needed. If your app sends one, it is ignored.

```
https://api.pokemontcg.io/v2/cards?q=name:charizard   →   https://your-server/v2/cards?q=name:charizard
```

Found a wrong card, or want to help? See [CONTRIBUTING.md](CONTRIBUTING.md). Many fixes need no programming.

## Run it

Needs Node 24 or newer. There are no runtime dependencies. The first start downloads the card data. After an update that uses newer data, the next start downloads it again.

```bash
npm start        # http://localhost:3000/v2/cards
```

Or with Docker, without downloading this repository. The first start takes a little longer, because it downloads the card data:

```bash
docker run -p 3000:3000 -v openptcg-data:/app/data -v openptcg-prices:/app/prices ghcr.io/malachithorne/openptcg
```

[`deploy/README.md`](deploy/README.md) explains how changes are tested, published and released.

| Setting | Default | What it does |
|---|---|---|
| `PORT` | `3000` | Port to listen on |
| `PUBLIC_URL` | `http://localhost:PORT` | Your public address, with `https://` or `http://`. Used in price links, so set it when you host this |
| `PRICES` | `on` | `off` stops the price downloads. Otherwise the server looks for new prices every 6 hours |
| `IMAGE_SOURCE` | `original` | `tcgdex` serves card image links from TCGdex, in case the original image host closes. TCGdex has no picture for some older and promo cards. Those keep the picture from another host, where we know one |
| `RATE_LIMIT` | `0` | Requests allowed per minute from one address. `0` means no limit. Over that, the answer is a 429 with `Retry-After`. Every answer except `/health` then [says how much is left](#request-limit) |
| `CLIENT_IP_HEADER` | none | The header your proxy puts the visitor's address in, such as `X-Forwarded-For` or `CF-Connecting-IP`. Set it when you use `RATE_LIMIT` behind a proxy, and only then, because visitors can fake it otherwise. Behind Cloudflare, your web server must also check that a request came through your own account: [how ours does it](deploy/README.md#put-cloudflare-in-front) |
| `MAX_VISITOR_MS` | `5000` | With `RATE_LIMIT` on, how much of the server's time one address may use per minute, so that a few slow searches cannot hold up everybody else. An ordinary name search takes about 10, and downloading every card about 1000. `0` turns this limit off |
| `MAX_STALL_MS` | `120000` | Milliseconds. A connection that takes no data for this long, or up to twice as long, is closed, so that answers nobody reads do not fill the memory. A slow one that keeps reading gets everything. With `RATE_LIMIT` on, one address may also have no more unfinished answers at once than requests per minute, and at most 100. `0` turns the time off |
| `SKIP_LIMIT_KEY` | none | A secret of at least 32 characters. Requests that send it in the header `X-Skip-Limit-Key` are not limited. For your own tests of a public server: keep it out of apps |
| `METRICS_PORT` | none | A second port with [numbers about use, speed and prices](#numbers-about-use). Keep it private |
| `METRICS_HOST` | `127.0.0.1` | Who can reach that port. By default only programs on the same computer. The Docker image uses `0.0.0.0`, so there the port is as open as you publish it, such as `-p 127.0.0.1:9464:9464` |
| `ANSWER_MEMORY_MB` | `64` | Memory for finished answers, which are sent again until the prices change. That is what lets a small server stand a rush. `0` makes every answer anew |
| `MAX_SEARCH_MS` | `1000` | A search that runs longer gets a 400, so that one search cannot hold up everybody else. `0` turns this limit off |
| `DATA_SOURCE` | GitHub | Another address to download the card data from, such as your own copy of the source repository |
| `TCGCSV_URL`, `CARDMARKET_URL` | the shops | Another address to download prices from, such as your own copy |
| `PRICES_DIR` | `data` | Where the last prices are kept, so a restart has prices straight away |
| `JAPANESE` | `on` | `off` leaves the [Japanese cards](#japanese-cards) out, which saves about 40 MB of memory |
| `HISTORY` | `off` | `on` saves each day's prices in `history.db` in `PRICES_DIR`, about 6 MB a month, and serves them at `/v2/cards/<id>/prices` |

The server does not start when it cannot understand a setting, and says which one. Upper and lower case do not matter in `on`, `off`, `original` and `tcgdex`.

`GET /health` reports the version, how many cards are loaded and the date of each shop's prices. `stale` turns true when prices are more than 3 days old, so point your monitoring at that. A failed price update is tried again after an hour, and the last good prices stay until it works. A download without prices, or that has lost more than a tenth of them, counts as failed.

Using an SDK? See [`docs/sdks`](docs/sdks) for how to point it at your server.

The [OpenAPI description](docs/openapi.yaml) has every address, parameter, field and header, with examples. Use it to look around or to generate a client. Our tests compare every answer with it.

### Request limit

With `RATE_LIMIT` on, every answer except `/health` has three headers, so an app can slow down before it gets a 429. Web pages can read them, and the `Retry-After` of a 429, too. The question a browser asks first (an `OPTIONS` request) is not counted and has none of them.

| Header | What it says |
|---|---|
| `RateLimit-Limit` | Requests allowed per minute |
| `RateLimit-Remaining` | How many are left right now. Also `0` when the time in `MAX_VISITOR_MS` is used up |
| `RateLimit-Reset` | Seconds until the full number is available again |

An answer that comes from a cache, such as the browser's, can show older numbers. When a network that keeps copies for everybody asks, such as Cloudflare, good answers have none of these headers, because they would tell visitors about each other. It is recognised by the header `CDN-Loop`.

### Numbers about use

With `METRICS_PORT` set, that port has two pages. They are for you, so only the same computer can open them. With Docker, publish the port as `127.0.0.1:9464:9464` for the same effect.

- `/metrics`: requests, response times, price downloads and memory, for Prometheus or Grafana.
- `/usage`: today's totals. A file for each day, with p50, p95 and p99, is kept in the folder `usage` in `PRICES_DIR`.

Visitors' addresses are never stored. To count visitors, each address is scrambled with a secret that is only in memory and thrown away every day. Searches that found nothing are kept only when at least 3 different visitors made them. After a restart, the visitor count of that day can be too low.

## What is the same

`/v2/cards`, `/v2/sets`, `/v2/types`, `/v2/subtypes`, `/v2/supertypes`, `/v2/rarities`, single cards and sets, and the older `/v1` endpoints.

See the [search guide](docs/search.md) for examples of words, phrases, wildcards, exact values, ranges, nested fields, combined filters, sorting, and field selection. The list endpoints also accept `page` and `pageSize`.

`npm test` replays requests recorded from the original API on 2026-12-29 and checks for the same answers. It also starts the real server and checks how it copes with bad price downloads, heavy searches, request limits and restarts.

## What is different

- Cards that tie in the sort order may come back in a different order.
- `hp:` searches include the newest sets. The original's index left many of those cards out.
- `NOT` works like `-`. The original ignored it.
- `legalities`, `printedTotal` and attack `damage` are always present. The original data leaves them out of a few recent cards.
- Cardmarket's public price guide has no separate "EX or better" price, so `lowPriceExPlus` repeats `lowPrice`. `germanProLow` and `suggestedPrice` are always 0, as they were in the responses we recorded.
- Cardmarket's price guide has a broken trend for some cards, such as 0.02 for a card whose lowest offer is 199.90. When the trend is at most a fifth of the lowest offer and of both averages, `trendPrice` and `reverseHoloTrend` show the 7-day average instead, and the price history leaves that day out.
- The request limit is off until you set `RATE_LIMIT`. Set it on any public server.
- `orderBy` takes at most 10 fields.
- One search can look up [about 500 cards by ID](docs/search.md#look-up-many-cards). A longer one gets a 431 that says so.
- `legalities.standard` follows the current rotation (marks H, I and J). The original stopped at 2024 and never marked its newest cards. The list is one line in `rules/standard.json`. The Expanded ban list is still the original's.
- A set's `total` counts every card in it. The original was a few cards short for six sets.
- Prices belong to the ordinary print of each card. The original sometimes used a rarer print, such as the shadowless Base Set. Every link agrees with the shop's own list on name and number, or name and attacks. A card that cannot be told apart from another print has no price: about 1 in 68 at TCGplayer. At Cardmarket it is about 1 in 29, half of them in 14 small sets, nearly all trainer kits, that have no price link there at all.
- `/v1` card and set details, searches and errors are tested against 9 recorded responses. The original v1 stopped getting new sets, returned searches in no fixed order and had older wording for some card fields; here it serves every set with the current data.

## Japanese cards

Put `/ja` in front of `/v2`. An app again changes only its address:

```
https://your-server/v2/cards?q=name:charizard   →   https://your-server/ja/v2/cards?q=name:リザードン
```

`/ja/v2/cards`, `/ja/v2/sets`, single cards and sets, `/ja/v2/types`, `/ja/v2/subtypes`, `/ja/v2/supertypes` and `/ja/v2/rarities` take the same `q`, `orderBy`, `select`, `page` and `pageSize`, and send the same shape. `/v2` and `/v1` never return a Japanese card. The original API had nothing like this.

There are 11,537 cards in 100 sets, from TCGdex, nearly all from December 2016 on. What to know:

- **IDs end their set in `_ja`**, such as `SV3_ja` and `SV3_ja-66`. English and Japanese sets share codes for different cards, such as `sv3`, so this lets an app keep both in one list. Capitals matter in an address, but not in a search.
- **Names and texts are Japanese.** Types, subtypes, supertypes and rarities are the English words, so filters such as `types:fire` work. Energy inside a text is always written like `[炎]`.
- **What TCGdex lacks is left out, never guessed.** Two fields can come from another Japanese card with exactly the same name, when all of those agree: `evolvesFrom` (620 cards) and `nationalPokedexNumbers` (199). 169 evolved Pokémon still do not say what they evolve from. For 17 of them other prints do not settle it: they disagree, or name a fossil card, which differs by series. 7,527 cards have no picture (`images` is `{}`), 2,936 no rarity, 15 Pokémon no attacks and 1 no HP. Mega Evolution cards are mostly not marked `MEGA`.
- **No prices, and `legalities` is always `{}`.** Japan has its own rotation, which our source does not give.
- **Most sets before December 2016 are missing.** For 26 sets from 1996 to 2006, 2,184 cards, TCGdex has a machine translation of the English card: its Venusaur is called 金星, the planet Venus. We leave those out. They come in by themselves once TCGdex has the real text. It names 79 more sets without any cards. Its Sword & Shield promos have no Japanese set name, so they are left out too.

## Keeping the cards up to date

The original data stops at Delta Reign (November 2026). One command brings in what is new:

```bash
npm install
npm run update-cards
```

1. **Find:** compares our cards with [TCGdex](https://github.com/tcgdex/cards-database) and converts the ones we lack into this API's format, in `imported/`. A few sets that TCGdex lacks, listed in `SHOP_SETS` in `scripts/sets.ts`, are read from TCGplayer's product list.
2. **Check:** leaves out cards without HP, attacks or text, and new sets with too many holes. A set shown as complete when it is not would mislead apps.
3. **Link:** matches each card with the shops' own product lists, and fills in missing artists, Pokédex numbers, flavor texts and rarities.
4. **Japanese:** writes TCGdex's Japanese cards to `imported/ja/` and counts what they lack.
5. **Report:** lists what was left out, and what TCGplayer sells that we still lack.

A GitHub workflow does this every Monday. When something changes, it puts the result on a branch and opens an issue, and a person checks it before it reaches `main`. Servers get new cards when they update to the new version.

To set how a set is named or to leave one out, edit `scripts/sets.ts`. To fix a card, use `corrections/`. Files in `imported/` are written again each time. `corrections/` does not reach Japanese cards yet.

## Price history

With `HISTORY=on`, the server keeps one price per card and day: TCGplayer's market price and Cardmarket's trend. `/v2/cards/sv3-125/prices?days=90` returns them for a chart. The original API had nothing like this.

If `history.db` is damaged or stays busy, the server says so in its log and runs without a history, and `/health` says `"history": false`. It never deletes or replaces the file, because most of it can often be saved.

The history starts on the day you turn it on. `npm run backfill-prices` adds TCGplayer's prices since February 8, 2024, from [tcgcsv.com's archive](https://tcgcsv.com/docs#usage-guidelines). That is about 3 GB from a site one person pays for, so run it once, keep the files, and only if you need the past. It needs 7-Zip and about 9 hours.

### Collect prices without a server

`npm run collect-prices` saves one day of prices and ends. Run it every 6 hours as a scheduled job (cron, or Task Scheduler on Windows) when no server is running all the time, because Cardmarket keeps no archive: a day nobody saved is gone. Once a day is not enough, because the shops publish at changing times.

It writes the same `prices.json` and `history.db` as the server, and Cardmarket's whole file of the day in `cardmarket/`, about 2 MB each. TCGplayer days it missed are filled from the archive, 30 at a time. It ends with code 1 when something is missing, so the job shows as failed. A day that is lost for good is reported once. Running it twice changes nothing.

Past prices belong to TCGplayer and Cardmarket. Check their terms before you publish a history or build something paid on it.

## Where the data comes from

- **Cards:** [PokemonTCG/pokemon-tcg-data](https://github.com/PokemonTCG/pokemon-tcg-data), downloaded at a fixed version. That repository has no license file, so this project does not include a copy.
- **35 promo cards** missing from that repository (`extra/recovered.json`), saved from the original API.
- **New sets and promos (`imported/`), picture links, and artists, Pokédex numbers and flavor text the source leaves out:** TCGdex, MIT licensed. See `NOTICE`. `npm run fill-gaps -- <TCGdex clone>` fills the gaps again.
- **Flavor text from another print:** when TCGdex lacks it too, 322 Pokémon without a rule box have the text of another print of the same card: same name, HP, attacks and everything else that matters in play. Only when all such prints agree. A promo can have a text of its own, so a wrong one is possible. `OWN_TEXT` in `scripts/fill-gaps.ts` lists the three we found. Most cards of nine sets since 2024 still have none: [#71](https://github.com/MalachiThorne/openptcg/issues/71).
- **Rarities the source data leaves out**, 509 of them: TCGplayer's word for the product, when it is Common, Uncommon, Rare, Promo or Holo Rare (`Rare Holo` here). A rarity we have is never replaced. Where a card has no rarity sign, as on most promos and trainer kits, the word is the shop's own. 35 cards still have none, because we know no TCGplayer product for them.
- **Japanese cards (`imported/ja/`):** TCGdex, MIT licensed. Pictures are links to TCGdex, only for cards it has one of.
- **Six sets TCGdex lacks, and the attacks and text missing from its trainer kits:** TCGplayer's product list, through [tcgcsv.com](https://tcgcsv.com). Each file in `imported/` names its sources under `source`. The shop's text was checked against the pictures of the cards, and differences are fixed in `corrections/`. This data belongs to TCGplayer, so check its terms before you use it commercially. To leave it out, delete the files whose `source` mentions TCGplayer, and each `rarity` in `mapping/facts.json`.
- **Pictures:** links to the hosts the source data uses, which are the Pokémon TCG API's own and Scrydex, or to TCGdex or TCGplayer. This project stores no pictures. `npm run check-pictures -- --all` finds broken links and other hosts. On 2027-01-01, 173 of 21,673 cards had no picture anywhere, nearly all from trainer kits, and 20 of 206 sets had no logo, 19 of them no symbol either. Their links lead nowhere, so show your own placeholder when a picture does not load. The links are not left out, because the original API's Python SDK stops with an error when one is missing.
- **Corrections:** made by hand, in `corrections/`. These win over everything else.
- **Price links:** `npm run mapping -- <TCGdex clone>` takes TCGdex's suggestions and checks each one against the shops' product lists.
- **Prices:** [tcgcsv.com](https://tcgcsv.com) for TCGplayer and Cardmarket's public price guide. Each server downloads its own copy. Check both sites' terms before you use prices commercially.

The code is MIT licensed. That license does not cover card text, names or images. Pokémon and its trademarks belong to Nintendo, Creatures and GAME FREAK. This is an unofficial fan project, not affiliated with them, the Pokémon TCG API, Scrydex, TCGplayer or Cardmarket.
