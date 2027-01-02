# Measurements

## Go beside TypeScript, after phase 3

**Go does clearly less work for each request. It does not need less memory unless it gets a limit.** With these numbers the owner decided on January 2, 2027 to go on with Go.

- **Measured:** January 2, 2027, by somebody who did not write the Go version. Five rounds in turn on a quiet PC, one core for the server, Linux in WSL2, AMD Ryzen 7 7735HS, Node 24.24.0, Go 1.27.5
- **Without** prices, limits and kept answers on both sides, because Go had none of them yet
- **Table:** the middle value, and the lowest and highest in brackets. Work is the processor time for one answer. Where the ranges meet, there is no difference

| Work for one answer, in ms | TypeScript | Go |
|---|---|---|
| card | 0.181 (0.180-0.213) | 0.061 (0.059-0.076) |
| name | 0.353 (0.304-0.357) | 0.187 (0.160-0.198) |
| word | 0.366 (0.323-0.366) | 0.207 (0.198-0.228) |
| set | 0.756 (0.638-0.801) | 0.629 (0.604-0.666), no difference |
| sets | 1.81 (1.80-1.96) | 0.93 (0.89-0.94) |
| page of 250 cards | 7.18 (7.07-7.69) | 4.21 (3.99-4.40) |
| list | 0.106 (0.103-0.111) | 0.049 (0.046-0.049) |
| rare | 0.894 (0.855-1.012) | 0.529 (0.508-0.553) |
| japanese | 0.330 (0.297-0.338) | 0.196 (0.186-0.214) |
| missing | 0.093 (0.090-0.110) | 0.048 (0.047-0.048) |
| whole set, all fields | 5.27 (5.24-5.32) | 2.63 (2.61-2.66) |
| version 1 card | 0.196 (0.179-0.203) | 0.064 (0.062-0.070) |
| version 1 search | 16.1 (15.8-18.5) | 5.9 (5.7-6.0) |
| slow search | 59.3 (57.9-65.9) | 41.2 (40.8-43.7) |
| **usual mix** | **0.732 (0.703-0.738)** | **0.455 (0.427-0.491)** |

| | TypeScript | Go |
|---|---|---|
| First answer after | 1.10 s | 1.34 s |
| Memory at rest | 190 MB (185-191) | 207 MB (193-242), no difference |
| Memory after use | 555 MB (462-580) | 293 MB (286-299) |
| Most memory | 699 MB (524-731) | 340 MB (328-360) |

**With prices, limits, counters and kept answers** the lead stays in work and goes in memory. For this, Go had a rough version of these parts that was thrown away afterwards, so the real ones can differ:

| | TypeScript | Go |
|---|---|---|
| Usual mix, work for one answer | 0.175 ms (0.170-0.177) | 0.100 ms (0.097-0.103) |
| Memory at rest | 220 MB | 323 MB |
| Memory after the mix | 433 MB | 432 MB |
| Memory with `GOMEMLIMIT` at 300 MB | | 300 to 307 MB, and then 0.115 to 0.118 ms of work |

Go spends about a quarter of the usual mix on tidying up memory. So a limit buys memory with work: 130 MB less for 15 to 18% more. The 700 MB planned in [decision 11](decisions.md#11-memory-in-go) are too high to show any of it.

**What this does not say:** how long a visitor waits, what happens in a rush, on two cores, or on the slower ARM cores of the real machine. That is [issue 31](https://github.com/malachithorne/openptcg/issues/121), with the finished parts.

## The layer around each connection

What [`conn.go`](../../internal/server/conn.go) costs. An ordinary card as a browser asks for it, packed with gzip, without prices. Limit of [issue 108](https://github.com/malachithorne/openptcg/issues/108): 2% more work.

| January 2, 2027, 12 starts with 30 turns of 3,000 requests each | Without | With | More work |
|---|---|---|---|
| Work for one card, mean | 77.4 µs | 78.1 µs | **0.9%** (single starts: -0.7 to 2.1%) |
| Control: the program without it against itself | 77.0 µs | 77.5 µs | 0.6% (-1.5 to 3.6%) |

So it costs about 0.7 µs, within the limit, and hardly more than the method can see. A single start proves nothing: in a shorter run before, one of four showed 3.7%. `BenchmarkLayer` has no network and a made-up answer, which makes the same cost look like 3%. Same PC and system as above, both programs on core 0 and asked in turn.

Again: build the server once as it is, and once with `web.Serve(l)` instead of `web.Serve(listener{l})`. Then, in Linux: `taskset -c 2-15 node experiments/bench/pair.mjs <folder> <without> <with> 12 30`. The folder needs `data/base.json`.

## Kept answers

With the real store of finished answers ([issue 109](https://github.com/malachithorne/openptcg/issues/109)). January 2, 2027, quiet PC, five starts of each side, same PC and system as above. Still without prices and limits. The table has the middle value, and the lowest and highest in brackets.

| Work for an answer that is sent again, in µs | TypeScript | Go |
|---|---|---|
| card | 63.7 (62.3-75.1) | 54.5 (51.5-64.6) |
| card that the visitor has already (304) | 56.9 (55.2-69.4) | 52.1 (49.8-57.7) |
| all sets | 59.4 (58.9-66.6) | 60.9 (59.2-64.1), no difference |
| page of 250 cards | 66.7 (66.0-78.4) | 68.3 (67.4-78.4), no difference |

**Go needs no more work than TypeScript, and hardly less.** What is left is the network, and both use the same one. The ranges of the two cards overlap a little as well, so the lead there is small. A new page costs Go 4,210 µs, a kept one 68.

| Memory in MB | TypeScript | Go |
|---|---|---|
| At rest | 354 (352-357) | 230 (213-247) |
| **64 MB of answers, just filled** | 513 (500-529) | **571 (557-598)** |
| The same, after use | 534 (529-536) | 422 (419-433) |
| Most of all | 544 (539-573) | 578 (571-601) |
| No kept answers: at rest | 349 (320-357) | 231 (229-237) |
| No kept answers: after the same requests | 426 (411-443) | 313 (302-321) |
| No kept answers: after use | 423 (413-427) | 249 (241-253) |

Filled means 60,000 short and 600 long answers that are all different, twice what there is room for. TypeScript's memory at rest is higher than in the first table. The wait is shorter here, 5 seconds and not 8, which is probably why: it depends on when Node last tidied up.

**While it fills, Go needs more than TypeScript: 258 MB more for a store of 64.** The store is not to blame. Go's own log says what was in use after each tidying up: 88 MB before, 152 to 162 MB with the store full, so 64 to 74 MB more, and about 200 MB while eight long pages were being made. But Go tidies up only when that has doubled, and gives memory back to the system slowly. A limit changes that, and costs work. One run of each, as a first look:

| Go, one run | Most memory | After use | Work for all requests |
|---|---|---|---|
| as it is | 602 MB | 420 MB | 24.1 s |
| `GOMEMLIMIT=400MiB` | 415 MB | 395 MB | 24.2 s |
| `GOGC=50` | 396 MB | 353 MB | 26.1 s |
| `GOMEMLIMIT=300MiB` | 316 MB | 300 MB | 27.7 s |

**From this I first wrote that 400 MB cost nothing. That was wrong.** With more runs, and with a store of 128 MB, which stands for the moment after new prices when there are two:

| Three runs of each, all filled as above | `GOMEMLIMIT=700MiB` | `GOMEMLIMIT=400MiB` | More work |
|---|---|---|---|
| 64 MB of answers: most memory | 576 to 582 MB | 415 MB | |
| 64 MB of answers: work | 10.4 to 11.8 s | 11.4 to 13.0 s | 0 to 10%, **7%** in all |
| 128 MB of answers: most memory | 714 to 715 MB | 428 to 429 MB | |
| 128 MB of answers: work | 18.3 to 20.8 s | 25.8 to 28.7 s | 37 to 41%, **39%** in all |

A second person measured the same: 4 to 8% and about 40%, with at most 597 to 603 MB against 416 to 419, and 716 against 428 to 433. With two stores Go has to tidy up four times as often to stay below 400 MB.

**For [issue 121](https://github.com/malachithorne/openptcg/issues/121):** measure the limit with prices, and while new prices come in under a rush. Until then it stays at 700.

Again: a folder with `app/` (the repository, with `data/base.json`) and the Go program `openptcg`, and then in Linux `taskset -c 2-15 node experiments/bench/kept.mjs work <folder> 5 6` (2 minutes) and `... memory <folder> 5` (10 minutes).

## The first numbers, for TypeScript

**Everything from here on is preliminary.** Other programs were busy on the same PC. The numbers show the order of size, not the truth to the percent. Do not compare them with those above: the questions, the settings and the day were others.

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
bash docs/go/experiments/bench/both.sh /tmp/both         # five rounds in turn, about 8 minutes
bash docs/go/experiments/bench/both.sh /tmp/both 1 0.05  # only to see that it runs, half a minute. Its numbers say nothing
```

It starts `node src/server.ts` and `./openptcg` one after the other, each alone on core 0, and ends with a table. The first version of this script was not fair, and was corrected for the numbers above:

| Now | Before, and why that was wrong |
|---|---|
| Both get the same fixed list of questions | Each picked its own by chance, so one could get the larger sets |
| A fixed number of questions, about a second of work for each kind | Two seconds of time. Go's garbage collection ran once in them or not at all, and the numbers jumped up to twofold |
| All questions are asked once before anything counts | Twenty of each kind. Node had not compiled its code by then |
| The program that asks stays off the server's physical core, both halves of it | It could run on the other half, and slowed the server down |
| Processor time in nanoseconds, over all threads | In steps of 10 ms |
| A fingerprint of the content for each kind, which has to be the same | Only the size |

The settings are the same for both. Each is there because Go cannot do a part yet:

| Setting | Why |
|---|---|
| `PRICES=off`, `HISTORY=off`, an empty `PRICES_DIR` | Go has no prices. Cards with them are larger, so the real numbers are higher for both |
| `RATE_LIMIT=0`, `MAX_VISITOR_MS=0` | Go has no limits |
| `ANSWER_MEMORY_MB=0`, and each address is used once | Go keeps no answers, and makes one for each who asks. TypeScript makes one for all who ask at the same moment |
| `MAX_SEARCH_MS=10000` | A search that waits for the core must not become a quick 400 |

Everything else is as usual: both languages, gzip, ETags. Run `npm run compare -- <TypeScript> <Go> --without-prices` first: only `/prices` may differ. The last line of the output says whether all answers were right and the content the same on both sides. If not, the script fails.

**What it does not show:** the work that limits, prices, kept answers and metrics will cost in Go, the slower ARM cores of the real machine, and more than one core. Go's memory is without the 64 MB for kept answers and without the limit of decision 11.

**What Go has to reach:** the standard of the project on the real size of server, and not worse than TypeScript in any line by more than a fifth. At most 150 MB for the cards, and an image of at most 25 MB. These limits are my proposal, written down before Go is measured, so that nobody can fit them to the result.
