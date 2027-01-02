# The issues, in order

Each is one pull request with one proof. The title links to the issue on GitHub. The numbers 01 to 55 are the order of work and not the numbers on GitHub.

**You are new here?** You can contribute without [pstack](https://github.com/cursor/plugins/tree/main/pstack). The part "How to work (pstack)" in an issue is for those who use it. What counts for everybody is the list "Done when". The reviewer runs the proof with you.

## What can run at the same time

Everything whose "Waits for" is done starts from `main`. At the very beginning these are [01](#01-go-module-rules-and-checks), [03](#03-let-the-recorded-answers-of-the-original-api-judge-any-server), [04](#04-ask-over-http-what-only-unit-tests-know-so-far), [05](#05-a-program-that-compares-two-servers-byte-by-byte).

Phase 4 is one line, one after the other, because each part changes how a request passes through `internal/server`. It belongs to one person or agent. Phase 5 can run beside it. Phase 7 starts after the switch and does not wait for the 30 days before the old server goes.

These pairs may be open at the same time but change the same file. Take turns: the second starts from the merged first.

| Pair | File |
|---|---|
| [22](#22-slow-visitors) and [27](#27-numbers-about-use) | `internal/server/server.go` |
| [23](#23-a-polite-stop) and [27](#27-numbers-about-use) | `internal/server/server.go` |
| [24](#24-prices-on-cards-and-pricesjson) and [28](#28-download-the-cards-at-the-first-start-and-a-health-check) | `cmd/openptcg/main.go` |
| [25](#25-download-prices-and-follow-the-shops-rules) and [28](#28-download-the-cards-at-the-first-start-and-a-health-check) | `cmd/openptcg/main.go` |
| [26](#26-price-history) and [28](#28-download-the-cards-at-the-first-start-and-a-health-check) | `cmd/openptcg/main.go` |
| [27](#27-numbers-about-use) and [28](#28-download-the-cards-at-the-first-start-and-a-health-check) | `cmd/openptcg/main.go` |
| [35](#35-send-a-share-of-the-questions-to-a-second-server) and [37](#37-guides-for-users-and-helpers) | `README.md` |
| [40](#40-retire-the-typescript-server) and [53](#53-check-corrections-and-cards-in-plain-words) | `.github/workflows/ci.yml` |
| [40](#40-retire-the-typescript-server) and [54](#54-the-weekly-update-runs-in-go) | `package.json` |

## Phase 1: Judge and foundation

### 01. Go module, rules and checks

An empty Go program in the repository that GitHub builds and tests next to the TypeScript version, and the rules for everybody who writes Go here. [On GitHub](https://github.com/malachithorne/openptcg/issues/91).

Waits for: nothing.

### 02. Security scan for the code

GitHub looks for security holes in both languages. Today it does so in neither. [On GitHub](https://github.com/malachithorne/openptcg/issues/92).

Waits for: [01](#01-go-module-rules-and-checks).

### 03. Let the recorded answers of the original API judge any server

The tests that matter most ask over HTTP, so that they can judge the Go version. [On GitHub](https://github.com/malachithorne/openptcg/issues/93).

Waits for: nothing. **Good for a newcomer.**

### 04. Ask over HTTP what only unit tests know so far

The remaining guarantees can judge any server. [On GitHub](https://github.com/malachithorne/openptcg/issues/94).

Waits for: nothing. **Good for a newcomer.**

### 05. A program that compares two servers byte by byte

Ask both versions the same questions, and list every difference. [On GitHub](https://github.com/malachithorne/openptcg/issues/95).

Waits for: nothing.

### 06. Settings

Read all settings once, at the start, with the same rules and the same messages. [On GitHub](https://github.com/malachithorne/openptcg/issues/96).

Waits for: [01](#01-go-module-rules-and-checks). **Good for a newcomer.**

## Phase 2: Cards and text

### 07. JSON that keeps its order

A small tree for JSON that is written exactly as JavaScript writes it. [On GitHub](https://github.com/malachithorne/openptcg/issues/97).

Waits for: [01](#01-go-module-rules-and-checks).

### 08. Folding, words and numbers as JavaScript reads them

The small functions that all searches rest on. [On GitHub](https://github.com/malachithorne/openptcg/issues/98).

Waits for: [01](#01-go-module-rules-and-checks). **Good for a newcomer.**

### 09. The order of text

Sort every field of every card as today. [On GitHub](https://github.com/malachithorne/openptcg/issues/99).

Waits for: [08](#08-folding-words-and-numbers-as-javascript-reads-them).

### 10. Load cards, sets and corrections

The same cards as today, from the same files. [On GitHub](https://github.com/malachithorne/openptcg/issues/100).

Waits for: [05](#05-a-program-that-compares-two-servers-byte-by-byte), [06](#06-settings), [07](#07-json-that-keeps-its-order), [09](#09-the-order-of-text).

### 11. The Standard rotation

Work out which cards and sets are Standard. [On GitHub](https://github.com/malachithorne/openptcg/issues/101).

Waits for: [10](#10-load-cards-sets-and-corrections). **Good for a newcomer.**

## Phase 3: Search and answers

### 12. Read an address as a browser does

The same path and the same parameters from every address, however odd. [On GitHub](https://github.com/malachithorne/openptcg/issues/102).

Waits for: [01](#01-go-module-rules-and-checks). **Good for a newcomer.**

### 13. Read the search language

The same tree from the same search, and the same searches refused. [On GitHub](https://github.com/malachithorne/openptcg/issues/103).

Waits for: [08](#08-folding-words-and-numbers-as-javascript-reads-them).

### 14. Find cards: word lists, wildcards and ranges

The same cards in the same order, without reading all of them. [On GitHub](https://github.com/malachithorne/openptcg/issues/104).

Waits for: [10](#10-load-cards-sets-and-corrections), [13](#13-read-the-search-language).

### 15. Sorting, pages and chosen fields

`orderBy`, `page`, `pageSize` and `select` as today. [On GitHub](https://github.com/malachithorne/openptcg/issues/105).

Waits for: [14](#14-find-cards-word-lists-wildcards-and-ranges).

### 16. The addresses of /v2, /ja/v2 and /health

Go answers over HTTP for the first time. [On GitHub](https://github.com/malachithorne/openptcg/issues/106).

Waits for: [11](#11-the-standard-rotation), [12](#12-read-an-address-as-a-browser-does), [15](#15-sorting-pages-and-chosen-fields).

### 17. The older /v1

The shapes, filters and headers of v1. [On GitHub](https://github.com/malachithorne/openptcg/issues/107).

Waits for: [16](#16-the-addresses-of-v2-jav2-and-health). **Good for a newcomer.**

## Phase 4: A server for the public

### 18. Our own answers for requests that Go refuses

Web pages can read every error, also those that Go's web server writes by itself. [On GitHub](https://github.com/malachithorne/openptcg/issues/108).

Waits for: [16](#16-the-addresses-of-v2-jav2-and-health).

### 19. Finished answers, ETag and gzip

Make each answer once, and keep it within a fixed memory. [On GitHub](https://github.com/malachithorne/openptcg/issues/109).

Waits for: [18](#18-our-own-answers-for-requests-that-go-refuses).

### 20. Limits for each visitor

One visitor cannot hold up the others. [On GitHub](https://github.com/malachithorne/openptcg/issues/110).

Waits for: [19](#19-finished-answers-etag-and-gzip).

### 21. Work slots

As many requests calculate at once as there are cores, and waiting costs nobody their time. [On GitHub](https://github.com/malachithorne/openptcg/issues/111).

Waits for: [20](#20-limits-for-each-visitor).

### 22. Slow visitors

Nobody holds memory for ever, and nobody on a slow line is cut off. [On GitHub](https://github.com/malachithorne/openptcg/issues/112).

Waits for: [21](#21-work-slots).

### 23. A polite stop

A restart harms nobody. [On GitHub](https://github.com/malachithorne/openptcg/issues/113).

Waits for: [22](#22-slow-visitors).

## Phase 5: Prices, history, numbers

### 24. Prices on cards, and prices.json

The same prices from the same file, and a file that the TypeScript version can read. [On GitHub](https://github.com/malachithorne/openptcg/issues/114).

Waits for: [16](#16-the-addresses-of-v2-jav2-and-health).

### 25. Download prices, and follow the shops' rules

Fetch prices as politely as today. [On GitHub](https://github.com/malachithorne/openptcg/issues/115).

Waits for: [24](#24-prices-on-cards-and-pricesjson).

### 26. Price history

The same history.db, readable by both versions. [On GitHub](https://github.com/malachithorne/openptcg/issues/116).

Waits for: [25](#25-download-prices-and-follow-the-shops-rules).

### 27. Numbers about use

The same charts go on without a gap. [On GitHub](https://github.com/malachithorne/openptcg/issues/117).

Waits for: [21](#21-work-slots), [26](#26-price-history). **Good for a newcomer.**

### 28. Download the cards at the first start, and a health check

The program starts on an empty computer. [On GitHub](https://github.com/malachithorne/openptcg/issues/118).

Waits for: [16](#16-the-addresses-of-v2-jav2-and-health). **Good for a newcomer.**

### 29. The price job

The daily price job as a command of the same program. [On GitHub](https://github.com/malachithorne/openptcg/issues/119).

Waits for: [26](#26-price-history), [28](#28-download-the-cards-at-the-first-start-and-a-health-check).

### 30. Prices from the past

Fill days that are missing in the history from the public archive. [On GitHub](https://github.com/malachithorne/openptcg/issues/120).

Waits for: [29](#29-the-price-job).

## Phase 6: Trial, switch, tidy up

### 31. The Docker image

One container that needs nothing else. [On GitHub](https://github.com/malachithorne/openptcg/issues/121).

Waits for: [23](#23-a-polite-stop), [27](#27-numbers-about-use), [28](#28-download-the-cards-at-the-first-start-and-a-health-check).

### 32. Publish and release two versions

Each commit has both images, and one setting says which of them goes live. [On GitHub](https://github.com/malachithorne/openptcg/issues/122).

Waits for: [31](#31-the-docker-image).

### 33. Load and endurance for the Go version

Know that it stands a rush, and by how much it beats today's version. [On GitHub](https://github.com/malachithorne/openptcg/issues/123).

Waits for: [31](#31-the-docker-image).

### 34. Faults in the Go code that the tests must notice

Know that the tests would notice a mistake. [On GitHub](https://github.com/malachithorne/openptcg/issues/124).

Waits for: [31](#31-the-docker-image).

### 35. Send a share of the questions to a second server

Compare real questions, without any visitor noticing. [On GitHub](https://github.com/malachithorne/openptcg/issues/125).

Waits for: [05](#05-a-program-that-compares-two-servers-byte-by-byte).

### 36. The trial copy on the server

Go answers real questions for 14 days, and nobody sees its answers. [On GitHub](https://github.com/malachithorne/openptcg/issues/126).

Waits for: [32](#32-publish-and-release-two-versions), [33](#33-load-and-endurance-for-the-go-version), [35](#35-send-a-share-of-the-questions-to-a-second-server).

### 37. Guides for users and helpers

Everybody finds their way with two languages. [On GitHub](https://github.com/malachithorne/openptcg/issues/127).

Waits for: [31](#31-the-docker-image). **Good for a newcomer.**

### 38. Rehearse the way back

The first time we go back is not an emergency. [On GitHub](https://github.com/malachithorne/openptcg/issues/128).

Waits for: [36](#36-the-trial-copy-on-the-server).

### 39. The switch

Go answers everybody. [On GitHub](https://github.com/malachithorne/openptcg/issues/129).

Waits for: [03](#03-let-the-recorded-answers-of-the-original-api-judge-any-server), [04](#04-ask-over-http-what-only-unit-tests-know-so-far), [34](#34-faults-in-the-go-code-that-the-tests-must-notice), [37](#37-guides-for-users-and-helpers), [38](#38-rehearse-the-way-back).

### 40. Retire the TypeScript server

One server, one language, and no trace of the trial. [On GitHub](https://github.com/malachithorne/openptcg/issues/130).

Waits for: [39](#39-the-switch), [30](#30-prices-from-the-past).

## Phase 7: The card tools

### 41. A program that compares a card tool in both languages

Run a card tool in TypeScript and in Go on the same input, and list every byte that differs. [On GitHub](https://github.com/malachithorne/openptcg/issues/131).

Waits for: [39](#39-the-switch).

### 42. Read TCGdex's card files, which are written in TypeScript

The Go tools read today's source of new cards, and never run a line of it. [On GitHub](https://github.com/malachithorne/openptcg/issues/132).

Waits for: [41](#41-a-program-that-compares-a-card-tool-in-both-languages).

### 43. Decisions about single sets in a file that anybody can edit

Our names, skipped sets and missing products stand in one JSON file instead of in code. [On GitHub](https://github.com/malachithorne/openptcg/issues/133).

Waits for: [41](#41-a-program-that-compares-a-card-tool-in-both-languages). **Good for a newcomer.**

### 44. The shops' product lists, and writing card files safely

The part that all tools with shop links share. [On GitHub](https://github.com/malachithorne/openptcg/issues/134).

Waits for: [41](#41-a-program-that-compares-a-card-tool-in-both-languages).

### 45. Turn TCGdex's cards into ours

The same card from the same source, in both languages. [On GitHub](https://github.com/malachithorne/openptcg/issues/135).

Waits for: [42](#42-read-tcgdexs-card-files-which-are-written-in-typescript).

### 46. Read cards from TCGplayer's list

The few sets that TCGdex lacks keep coming from the shop's list. [On GitHub](https://github.com/malachithorne/openptcg/issues/136).

Waits for: [45](#45-turn-tcgdexs-cards-into-ours), [43](#43-decisions-about-single-sets-in-a-file-that-anybody-can-edit), [44](#44-the-shops-product-lists-and-writing-card-files-safely).

### 47. Card tool: links to the shops

`cardtools mapping` writes `mapping/links.json`. [On GitHub](https://github.com/malachithorne/openptcg/issues/137).

Waits for: [42](#42-read-tcgdexs-card-files-which-are-written-in-typescript), [43](#43-decisions-about-single-sets-in-a-file-that-anybody-can-edit), [44](#44-the-shops-product-lists-and-writing-card-files-safely).

### 48. Card tool: new English cards

`cardtools sync` writes `imported/`. [On GitHub](https://github.com/malachithorne/openptcg/issues/138).

Waits for: [46](#46-read-cards-from-tcgplayers-list), [47](#47-card-tool-links-to-the-shops).

### 49. Card tool: Japanese cards

`cardtools sync-japanese` writes `imported/ja/`. [On GitHub](https://github.com/malachithorne/openptcg/issues/139).

Waits for: [45](#45-turn-tcgdexs-cards-into-ours), [44](#44-the-shops-product-lists-and-writing-card-files-safely).

### 50. Card tool: missing facts

`cardtools fill-gaps` writes `mapping/facts.json`. [On GitHub](https://github.com/malachithorne/openptcg/issues/140).

Waits for: [42](#42-read-tcgdexs-card-files-which-are-written-in-typescript), [44](#44-the-shops-product-lists-and-writing-card-files-safely).

### 51. Card tool: pictures

`cardtools pictures` finds cards without a picture, and writes `mapping/pictures.json`. [On GitHub](https://github.com/malachithorne/openptcg/issues/141).

Waits for: [46](#46-read-cards-from-tcgplayers-list).

### 52. Card tool: what we lack

`cardtools coverage` lists what TCGplayer sells and we do not have. [On GitHub](https://github.com/malachithorne/openptcg/issues/142).

Waits for: [43](#43-decisions-about-single-sets-in-a-file-that-anybody-can-edit), [44](#44-the-shops-product-lists-and-writing-card-files-safely). **Good for a newcomer.**

### 53. Check corrections and cards in plain words

Whoever corrects a card in the browser still reads in plain words what is wrong. [On GitHub](https://github.com/malachithorne/openptcg/issues/143).

Waits for: [43](#43-decisions-about-single-sets-in-a-file-that-anybody-can-edit). **Good for a newcomer.**

### 54. The weekly update runs in Go

New cards arrive each week without TypeScript. [On GitHub](https://github.com/malachithorne/openptcg/issues/144).

Waits for: [48](#48-card-tool-new-english-cards), [49](#49-card-tool-japanese-cards), [50](#50-card-tool-missing-facts), [51](#51-card-tool-pictures), [52](#52-card-tool-what-we-lack), [53](#53-check-corrections-and-cards-in-plain-words).

### 55. Remove the TypeScript card tools

No TypeScript is left in the product or in the card tools. [On GitHub](https://github.com/malachithorne/openptcg/issues/145).

Waits for: [40](#40-retire-the-typescript-server), [54](#54-the-weekly-update-runs-in-go).
