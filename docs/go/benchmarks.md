# Measurements

**All numbers are preliminary.** Other programs were busy on the same PC. They show the order of size, not the truth to the percent. Before Go is judged, both versions are measured on the same quiet day with the same scripts.

- **Measured:** January 1, 2027, the TypeScript version on Node 24.24.0, with all English and Japanese cards
- **Computer:** a laptop with 16 threads, Linux in WSL2 with 7.5 GB. The server on the real machine has slower ARM cores
- **How often:** three times each. Tables show the middle value, and the lowest and highest in brackets

## Start, memory and size

Server on two cores. "At rest" is 8 seconds after the first answer.

| | TypeScript | Go |
|---|---|---|
| First answer after | 2.4 s (2.3-3.2) | |
| Processor time for the start | 3.5 s (3.1-4.9) | |
| Memory at rest | 218 MB (216-335) | |
| Most memory while starting | 387 MB (383-389) | |
| First answer after, without Japanese | 2.3 s (1.9-2.5) | |
| Memory at rest, without Japanese | 315 MB (313-318) | |
| Most memory in the slower rush below | 509 MB (504-518) | |
| Time to stop | 31 ms (29-55) | |
| Image to download, amd64 / arm64 | 55.7 / 55.5 MB | |

Memory at rest says little: it depends on when Node last tidied up. That is why it looks lower with Japanese than without. Compare the most memory.

The image is without the cards, which are downloaded at the first start. Its unpacked size was not measured.

## One kind of request at a time

The server has one core, and 8 requests wait at once. "Work" is the processor time for one answer, and matters more than the count, because other programs change it less. "New" means that the server keeps no answers. "Kept" is with the usual 64 MB for finished answers. No answer was wrong.

| Kind | KB sent | Work, new (ms) | A second, new | Work, kept (ms) | A second, kept | Go |
|---|---|---|---|---|---|---|
| card | 0.9 | 0.81 (0.59-0.86) | 1225 (1151-1694) | 0.56 (0.40-0.57) | 1742 (1724-2490) | |
| name | 1.9 | 1.73 (1.35-2.06) | 575 (485-734) | 0.64 (0.48-1.42) | 1558 (701-2097) | |
| word | 2.9 | 1.87 (1.58-2.08) | 535 (479-633) | 0.91 (0.67-0.99) | 1094 (1012-1491) | |
| set | 8.4 | 4.53 (4.16-6.07) | 220 (165-240) | 0.69 (0.40-0.95) | 1396 (1027-2354) | |
| sets | 7.8 | 0.91 (0.66-0.94) | 1049 (1032-1464) | 0.09 (0.08-0.14) | 9238 (5630-9313) | |
| page | 64.4 | 25.63 (14.50-26.98) | 39 (37-69) | 2.76 (0.62-20.09) | 356 (49-1458) | |
| list | 0.3 | 0.31 (0.17-0.38) | 3170 (2516-5689) | 0.08 (0.07-0.12) | 9176 (6331-9823) | |
| rare | 3.8 | 5.71 (4.06-6.00) | 175 (166-245) | 4.72 (4.32-6.52) | 212 (153-230) | |
| japanese | 1.1 | 1.25 (0.76-1.25) | 800 (799-1323) | 0.27 (0.25-0.34) | 3584 (2792-3955) | |
| missing | 0.1 | 0.16 (0.14-0.23) | 6261 (4168-7037) | 0.23 (0.21-0.39) | 4295 (2422-4553) | |
| whole set, all fields | 41.7 | 2.36 (2.23-3.04) | 421 (323-446) | 0.14 (0.09-0.18) | 5586 (3649-8290) | |
| past prices | 0.2 | 0.28 (0.25-0.41) | 3529 (2332-3922) | 0.39 (0.30-0.42) | 2517 (2338-3354) | |
| version 1 card | 0.6 | 0.12 (0.08-0.18) | 8359 (5015-12589) | 0.10 (0.09-0.10) | 8029 (8010-8994) | |
| version 1 search | 10.1 | 4.05 (2.37-9.76) | 246 (101-419) | 0.10 (0.09-0.12) | 7778 (6167-8735) | |
| slow search | 71.8 | 15.94 (9.06-26.36) | 62 (38-110) | 0.13 (0.11-0.14) | 5095 (4991-6573) | |

What to read from it:

- **Long pages cost most.** A page of 250 cards takes about 26 ms of work, 30 times a single card. This is where Go has to show something.
- Rare searches gain little from kept answers, because each is asked only once or twice.
- Differences of a third between the two halves of the table can be chance. Look at "missing" and "past prices": those are never kept, and still differ.

## A rush

The project's own test, `npm run load`, with two cores for the server.

**At the full pace (a million people in five minutes), 45 seconds, three times: not usable.** Other programs kept the PC at 94 to 96%. The test program could not send all its requests, and the API got too little processor time.

| | Run 1 | Run 2 | Run 3 |
|---|---|---|---|
| Requests a second, of 3,334 wanted | 1,745 | 1,763 | 1,717 |
| 99 of 100 answers within | about 13 s in all three | | |

This does not mean that the API fails. The project's own record from a quiet PC says: passed, 99 of 100 answers within 33 ms, 79% of one core. I did not repeat that.

**At a third of the pace, 45 seconds, three times: all three missed the limit of 250 ms**, and no answer was wrong in runs 2 and 3. The beginning of run 1 was lost from the log.

| | Run 1 | Run 2 | Run 3 | Go |
|---|---|---|---|---|
| Half of all answers within | lost | 0.8 ms | 1.7 ms | |
| 99 of 100 within | over 250 ms | 444 ms | 3,085 ms | |
| Requests never sent | lost | 93 | 1,958 | |
| Processor, of one core | 86% | 73% | 86% | |
| Most memory | 509 MB | 504 MB | 518 MB | |

Half the answers came within 2 ms, but the slowest ones took seconds, and it changed seven-fold between two equal runs. That fits a busy PC, but does not prove it. **The test on a quiet PC is still needed**, for TypeScript too.

## Parts of Go that were tried

These are experiments, not the finished program. They do not fill the Go column.

| | Node | Go |
|---|---|---|
| Compress 800,000 bytes | 10.2 ms, 88,192 bytes | 5.7 ms, 92,591 bytes |
| Read one card's prices from `history.db` | not compared | 7 to 20 µs, depending on the library |
| All 33,210 cards in memory, as trees | not compared alone | 59 MB, 216 to 232 MB taken from the system while reading |
| Write a page of 250 cards, then compress it | not compared alone | 0.56 ms, then 2.2 ms |

## The rules for the final numbers

They come from pstack's skill benchmark-checklist. The numbers above do not meet them: three runs and not five, TypeScript alone, a busy PC, and what limited them was not looked at. So they are a first impression, and **no winner may be named from them**.

1. **Write the sentence first.** For example: "Go needs half the work for a page of 250 cards, with all cards loaded, on two cores".
2. **A quiet PC.** Write down `uptime` and `nproc`. At full pace, the sending program must have room to spare, or it is what was measured.
3. **Both sides as they go live:** the images, their usual settings, the same cards, prices and history.
4. **Alternate:** TypeScript, Go, TypeScript, Go, at least five times each. Give the middle value and the range. A difference smaller than the range is no difference.
5. **Say what limits it.** Take a profile in an extra run that is not counted: `node --cpu-prof`, and Go's `pprof`.
6. **Count wrong answers, and check right ones.** A server that quickly says 500 wins every race. Run `npm run compare` against the same two servers first.
7. **Say what it means for a visitor.** Half the work on something that takes a hundredth of the time changes nothing.

**When:** after [issue 17](https://github.com/malachithorne/openptcg/issues/107), for the decision to go on, with single requests and memory only. After [issue 31](https://github.com/malachithorne/openptcg/issues/121), for everything.

## Measure again

In Linux, from this folder. The scripts use a folder of their own, `~/openptcg-goplan`.

```
bash experiments/bench/setup.sh        # once
bash experiments/bench/start.sh        # start and memory, 2 minutes
node experiments/bench/kinds.mjs 2     # one kind at a time
bash experiments/bench/rush-third.sh   # a third of the pace, 3 minutes
bash experiments/bench/rush.sh         # the full pace, quiet PC only
```

For Go, replace `src/server.ts` in the scripts with the Go program. [Issue 33](https://github.com/malachithorne/openptcg/issues/123) does this properly and fills the column.

### TypeScript and Go side by side

For the decision after phase 3: single requests and memory, without a rush. Both versions come from **the same commit**. In the repository, with the source cards in `data/base.json`:

```
mkdir -p /tmp/both && git archive -o /tmp/both/app.tar HEAD && cp data/base.json /tmp/both/
CGO_ENABLED=0 GOOS=linux GOARCH=amd64 go build -o /tmp/both/openptcg ./cmd/openptcg
```

Then in Linux, on a quiet PC, with that folder:

```
bash docs/go/experiments/bench/both.sh /tmp/both        # five rounds in turn, about 8 minutes
```

It starts `node src/server.ts` and `./openptcg` one after the other, each alone on core 0, with these settings. Each is there because Go cannot do a part yet:

| Setting | Why |
|---|---|
| `PRICES=off`, `HISTORY=off`, an empty `PRICES_DIR` | Go has no prices. Cards with them are larger, so the real numbers are higher for both |
| `RATE_LIMIT=0`, `MAX_VISITOR_MS=0` | Go has no limits |
| `ANSWER_MEMORY_MB=0`, and each address is used once | Go keeps no answers, and makes one for each who asks. TypeScript makes one for all who ask at the same moment |
| `MAX_SEARCH_MS=10000` | A search that waits for the core must not become a quick 400 |

Everything else is as usual: both languages, gzip, ETags. Run `npm run compare -- <TypeScript> <Go> --without-prices` first: only `/prices` and what belongs to [#108](https://github.com/malachithorne/openptcg/issues/108) may differ. `bad` has to be 0 in every line, and `kb` nearly the same for both in the lines that always ask for the same, such as "whole set" and "slow search": Go's gzip makes up to 8% more. The other lines pick cards and sets by chance.

**What it does not show:** the work that limits, prices, kept answers and metrics will cost in Go, the slower ARM cores of the real machine, and more than one core. Go's memory is without the 64 MB for kept answers and without the limit of decision 11.

**What Go has to reach:** the standard of the project on the real size of server, and not worse than TypeScript in any line by more than a fifth. At most 150 MB for the cards, and an image of at most 25 MB. These limits are my proposal, written down before Go is measured, so that nobody can fit them to the result.
