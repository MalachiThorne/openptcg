# Contributing

Thank you for helping. Many fixes need no programming at all, only a card and a careful eye: to correct a card you need neither Go nor TypeScript.

Please read the [security policy](SECURITY.md) before reporting a vulnerability
and the [code of conduct](CODE_OF_CONDUCT.md) before participating.

Pick something from the [starter issues](https://github.com/MalachiThorne/openptcg/issues?q=is%3Aissue%20is%3Aopen%20label%3A%22good%20first%20issue%22) and leave a comment saying you are on it, so two people don't do the same work. For a mistake you found yourself, just open a pull request.

## Fix a card, in your browser

1. Find the card's ID. It is in the card's address, such as `sv3-125` in `/v2/cards/sv3-125`. The part before the dash is the set.
2. Open [`corrections/`](corrections). If there is a file for the set, such as `sv3.json`, edit it with the pencil button. If not, choose **Add file → Create new file** and name it `corrections/sv3.json`.
3. Write only the fields that are wrong:

   ```json
   {
     "me55-96": { "evolvesFrom": "Zorua" },
     "me55-97": { "hp": "120", "flavorText": null }
   }
   ```

   `null` removes a field. Numbers in quotes stay in quotes: `hp` is `"120"`, but `nationalPokedexNumbers` is `[571]`. Every card and set needs a comma after it except the last.
4. Choose **Propose changes** and open the pull request. Say how you know, for example "read from the card picture" or a link to the shop page.

An automatic check reads your file and tells you in plain words if something is off. The first time you contribute, a maintainer has to start that check, so it may take a while to appear.

**What counts as proof:** the printed card, or a clear picture of it. Another card database can be wrong in the same way, so use it to find mistakes, not to settle them.

### Fix a price

`tcgplayerProduct` and `cardmarketProduct` say which shop product a card's price comes from. For TCGplayer, it is the number in the address: `tcgplayer.com/product/84198/…` is `84198`. For Cardmarket, it is the `idProduct` number in the link that `/prices/cardmarket/<card id>` on this API sends you to, or in [Cardmarket's public product list](https://downloads.s3.cardmarket.com/productCatalog/productList/products_singles_6.json).

Pick the ordinary print, not a first edition, stamped or oversized one. No price is better than another card's price, so leave a card out when you cannot tell.

## Change the code

You need Node 24 or newer.

```bash
npm install
npm run data        # downloads the card data once
npm start           # http://localhost:3000/v2/cards
npm test            # about 20 seconds, no network needed
npm run e2e         # a few seconds: uses a real server the way an app does
npm run check       # before you open a pull request: everything GitHub checks that is possible here
```

[How this API is tested](docs/testing.md) explains what each kind of test is for, and how to add one.

| Where | What |
|---|---|
| `src/app.ts` | The `/v2` addresses, sorting and paging |
| `src/v1.ts` | The older `/v1` addresses |
| `src/query.ts` | The search language |
| `src/store.ts` | Puts cards, sets and corrections together |
| `src/prices.ts` | Daily price downloads |
| `src/history.ts` | Past prices, in SQLite |
| `src/legality.ts` | The Standard rotation |
| `src/server.ts`, `src/http.ts`, `src/limit.ts` | The Node server, caching and request limits |
| `scripts/` | Tools that prepare data. `npm start` and the Docker image run only `start.ts` and `fetch-data.ts`, which download the cards |
| `e2e/` | End-to-end tests, for a server started here or, with `npm run e2e -- <address>`, any other. There is a file for each resource. Every answer is compared with `docs/openapi.yaml`, so describe a new field there first |
| `test/` | Tests of single parts, and of a real server in trouble |
| `deploy/` | How a version goes live |
| `corrections/` | Card fixes made by hand |
| `rules/` | Decisions that people make about all cards: `standard.json` has the marks allowed in Standard |
| `mapping/`, `imported/` | Written by scripts. Japanese cards are in `imported/ja/`; `corrections/` does not reach them yet, so fix those at [TCGdex](https://github.com/tcgdex/cards-database). Don't edit these files: a correction does the same and is never overwritten |

A few rules keep this useful as a replacement:

- **Match the original API.** Apps switch by changing one address, so IDs, field names and response shapes stay the same. If something has to differ, add it to "What is different" in the README.
- **No runtime dependencies.** If you think one is needed, open an issue first.
- **Test what you change.** Add a test that fails without your change. [Which ones a new address needs](docs/testing.md#add-a-test).
- **Never break an app.** `npm run contract` fails when an address, parameter or field is gone, renamed or no longer promised.
- **Keep to the [minimum standards](docs/standards.md)** for speed, correctness and good manners. `npm run load` tests the speed.
- **One thing per pull request.** Small ones get merged faster.

For anything big, open an issue before you start, so you don't build something that won't be merged.
