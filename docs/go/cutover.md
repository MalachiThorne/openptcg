# From the old version to the new one, and back

The old version is TypeScript, the new one is Go. Both are in the same repository, answer the same questions, and read the same files. The change is one tag on one image. So is the way back.

Nothing here has been tried on the real server yet. Issues [31](https://github.com/malachithorne/openptcg/issues/121), [32](https://github.com/malachithorne/openptcg/issues/122), [36](https://github.com/malachithorne/openptcg/issues/126), [38](https://github.com/malachithorne/openptcg/issues/128) and [39](https://github.com/malachithorne/openptcg/issues/129) build and try it.

## Before the switch

Every line needs a tick and a link to its proof.

- [ ] `npm run judge` passes against the Go image, on Linux
- [ ] The recorded answers of the original API pass, all three versions of the addresses
- [ ] The comparer finds no difference in 100,000 questions that is not on the list of accepted ones
- [ ] The Python library works without a change
- [ ] A million people in five minutes, with 99 of 100 answers under 250 ms, plain and with `--cloudflare`, on a quiet PC
- [ ] `npm run endurance` passes, and the faults in the Go code are noticed by the tests
- [ ] The trial copy ran for 14 days, and every difference has an explanation
- [ ] The way back was [rehearsed](https://github.com/malachithorne/openptcg/issues/128) with real data, and took under 10 minutes
- [ ] Somebody who did not build it tried exactly this version the way a user would, and wrote PASS
- [ ] The charts and the watcher work with the Go version
- [ ] The owner has said yes on the day itself. The question to them says how many days are left until March 1, 2027, or that it has passed

If one is missing, TypeScript stays. That harms nobody, because it already does the job. **No part of the March 1 date depends on Go.** TypeScript goes live as soon as there is a server, and waits for nothing here.

No days are blocked. But just before March 1 many apps move over at once, and a switch in those days adds a risk at the worst time. So the number of days is part of the question.

## The trial

The Go version runs next to the live one and answers the same questions. Visitors never see its answers.

1. A visitor asks the live TypeScript server and gets the answer, as always.
2. After that, the server asks the Go copy the same address, for a share of the questions. Start with 1 in 100.
3. It compares the status, the headers and the content.
4. It counts "same" and "different". For a difference it writes down the address, at most 200 lines. The file is deleted after 14 days.

**Privacy.** Only the address (such as `/v2/cards?q=name:pikachu`) and the wish for a compressed answer are passed on. Who asked is not. An address can hold words that somebody typed, so the README says so in one sentence. With that, the owner approved the trial on 2027-01-01.

**The shops are not asked twice.** The copy runs with `PRICES=off` and reads the live version's price folder without being able to change it. It starts again when `prices.json` changes. For a moment the two have prices of different days. So a difference is asked again after 2 minutes, and counts only if it is still there.

**The live version is safe.** The copy gets at most 500 MB and half a processor core. At most 5 questions wait for it, 2 seconds each. Without the setting `SHADOW_URL`, none of this runs.

**Room.** The TypeScript version used up to 543 MB in the tests here. Both fit on the server with 2 GB, but not on the one with 1 GB. On the small one, leave the trial out, run the comparer on a PC with many more made-up questions, and say in the issue that no real questions were compared.

**A difference is one of three things.** A mistake in Go: fix it, and the 14 days start again if visitors could have noticed. A mistake in TypeScript: fix both. A difference that nobody can notice: write it on the list with the reason.

## The switch

**Get ready, a day before**

1. Save `prices.json`, `history.db` and the folder `usage` from the server. Copy `history.db` with SQLite's own backup (`VACUUM INTO`), because its newest lines can be in the file next to it.
2. Write down the 12 characters of the TypeScript version that is live now.
3. On the server, download that version by name: `docker pull ghcr.io/malachithorne/openptcg:<12 characters>`. Otherwise the tidying after each release can remove it, and the way back has to wait for a download.
4. Pause merges into `main`.

**Switch, on a quiet morning with hours of free time after it**

1. Set the repository variable `LIVE_VERSION` to `go`. [Issue 32](https://github.com/malachithorne/openptcg/issues/122) adds it. Without it, **the next merge into `main` would put TypeScript back**, because every merge releases a version.
2. GitHub → Actions → Release → Run workflow → `<12 characters>-go`.
3. The script moves the tag `live`. The server looks for it every minute.
4. The script then checks from the outside. If the check fails, it goes back by itself.
5. Run the end-to-end tests against the live address. A release by hand leaves them out today.

Visitors can see errors for the seconds in which the old container stops and the new one starts. That is so with every release today. TypeScript needed 2 to 3 seconds to start here. Go has to be measured.

## Watch

| When | What | Go back if |
|---|---|---|
| First hour, all the time | Errors (status 5xx), waiting times, memory | More than 1 answer in 1,000 is a 5xx for 5 minutes, or 99 of 100 answers take longer than 250 ms for 10 minutes |
| First day, every few hours | The same, and the first price download | Prices are missing or older than before |
| First week, daily | Memory over days, `history.db` has a new day every day, `/usage` goes on | Memory grows every day without stopping |
| Any time | The watcher `watch.yml` opens an issue, or a user reports a different answer | The answer is wrong and cannot be fixed the same day |

**If in doubt, go back first and look for the reason after.** Going back costs nothing.

## Back within minutes

**The usual way, with GitHub**

1. Set `LIVE_VERSION` to `typescript`.
2. Actions → Release → Run workflow → the 12 characters you wrote down.

**The quick way, on the server, also when GitHub is down**

1. In `/opt/openptcg`, write the line `TAG=<12 characters>` into the file `.env`.
2. Run `systemctl start openptcg`. The minute-by-minute check uses the same file, so it does not undo this.
3. Later do the usual way as well, and remove the line. As long as it is there, **no new version arrives**.

Step 2 of the quick way also asks GitHub's image store for the image. If the store is down, run `docker compose up -d --pull never api` instead.

**Why the saved data fits both**

| Data | Why it fits | Proof |
|---|---|---|
| `history.db` and its two neighbours | Same tables, and the same file format of SQLite | Tried: Node and Go wrote into one file at the same time. 39,943 rows read the same afterwards, and SQLite's own check was fine |
| `prices.json` | Same form | Test in [issue 24](https://github.com/malachithorne/openptcg/issues/114), both ways |
| `usage` | Same form, and a day goes on where it stopped | Test in [issue 27](https://github.com/malachithorne/openptcg/issues/117), both ways |
| `data/base.json` and the others | Same files, downloaded from the same place | Test in [issue 28](https://github.com/malachithorne/openptcg/issues/118) |

Until TypeScript is removed, **the form of these files must not change**. A change would close the way back. The files belong to user number 1000 in both images.

## When may the old version go?

All of these:

- [ ] 30 days live with Go in a row, without going back
- [ ] March 1, 2027 has passed, so that the way back is there when most apps move over
- [ ] One new set of cards arrived through the weekly update, and one correction by a helper went live
- [ ] No open issue about a different answer
- [ ] Everything the TypeScript tests guarantee is also tested for Go, see [compatibility](compatibility.md)
- [ ] The owner has said yes

Then [issue 40](https://github.com/malachithorne/openptcg/issues/130) removes the old server and everything that was built only for the trial: the sender, `LIVE_VERSION`, the ending `-go` and most of the comparer. The tag `typescript-final` and its image stay for at least 90 days more.

The card tools have their own phase and their own proof. Until [issue 55](https://github.com/malachithorne/openptcg/issues/145), the few files of `src/` that they need stay. For people who correct cards nothing changes at any point.
