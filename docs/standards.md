# Minimum standards

What this API has to meet before it is released, and keep meeting afterwards. A standard that is not met yet says so, with the issue about it. Change a limit only in a pull request that says why.

## Speed: one million people in five minutes

```bash
npm run load
```

This starts a server and sends it 3,334 new visitors a second for five minutes, after ten seconds in which the crowd grows. Each has an address of their own. They share at most 2,500 connections, as behind a proxy. Most ask for popular cards and sets, some for searches nobody made before, and a few for cards that do not exist. It needs [k6](https://grafana.com/docs/k6/latest/set-up/install-k6/), and Linux with at least 8 processor cores: two are for the server, as on the small server it is meant for, and the others for the visitors. On another system it runs without that limit and does not check the memory, and says so.

| | Limit |
|---|---|
| 95 of 100 answers (p95) | under 100 ms |
| 99 of 100 answers (p99), all together and for each kind of request | under 250 ms |
| Right answers: the expected status, and not empty. What is in them is the work of the other tests | over 99.9% |
| Visitors the server kept waiting so long that the test could not send them | under 0.1% |
| Memory of the server | under 1 GB |

The same rush over HTTPS, with the web server and settings of [`deploy/oracle`](../deploy/oracle/server.yaml) on the same two cores. It also needs [Caddy](https://caddyserver.com/docs/install) and `npm ci`:

| | Who comes | What has to pass |
|---|---|---|
| `npm run load -- --cloudflare` | A million people through Cloudflare. It answers from copies that are under 5 minutes old, and passes the rest on over at most 500 connections that stay open. The test works out what the rest is: about 80,000 requests | All the limits above |
| `npm run load -- --https USERS=400000` | 400,000 people without Cloudflare, and every one makes a new encrypted connection | All the limits above |
| `npm run load -- --cloudflare COPIES=off` | The worst case: Cloudflare has a copy of nothing | No limit. To compare changes |

The time counts from the start of the connection to the last byte. The memory is that of both programs together.

**When:** run the first and `--cloudflare` in full before a release that changes how requests are answered, and write the results into the pull request. Every pull request runs a small one without HTTPS, 200,000 people's pace for 30 seconds, with the same limits. Let nothing else work on the computer meanwhile: a build next to it made the same run fail.

**What we measured** is in [the table below](#results).

**What it does not show.** The visitors are on the same computer, so the internet is missing, and so are Docker's network and Cloudflare itself. Encryption costs more than the answer: making a new connection for everybody takes the web server about 1 ms each, and no setting we tried changed that much. So a million people in five minutes need a network in front that keeps answers close to visitors. [How to put Cloudflare in front](../deploy/README.md#put-cloudflare-in-front) is prepared, but not switched on. A server that just started, or just got new prices, has no answers ready: if the full rush hits it in that same second, people wait two to three seconds until it has caught up.

Only ever test a server of your own. A test like this against somebody else's is an attack.

## Always

| | Standard | Checked by |
|---|---|---|
| **Same as the original** | No ID, field name or shape of `/v2` and `/v1` changes | Recorded answers in `npm test`; the official Python SDK in CI |
| **Described** | Every address, parameter, status, header and field is in `docs/openapi.yaml`, with examples that are true | `npm run e2e` compares every answer |
| **Never breaks an app** | Nothing that is described goes away, gets another name or type, or stops being guaranteed. An exception has its reason in `docs/breaking-changes.txt` | `npm run contract` |
| **The same everywhere** | Every answer keeps the rules in `e2e/rules.ts`: content type, use from web pages, 5 minutes in caches and errors never, one shape for errors, honest limits. Each address takes at most 500 ms of the server's time | `npm run e2e` |
| **Tested** | A change comes with a test that fails without it. All tests pass | CI |
| **A new address** | brings its description with examples, a suite for normal use and for what goes wrong, and two faults that its tests notice. [How](testing.md#add-a-test) | Review |
| **Tests that notice** | No fault in `scripts/faults.ts` slips through without a reason | `npm run faults`, after larger changes to the tests |
| **Reliable** | Bad downloads, a full disk, damaged files, sudden stops and visitors who leave do not stop the server. A polite stop finishes what was begun within 5 seconds | `npm test` |
| **Lasting** | Memory and open connections stop growing | `npm run endurance`, a minute for every pull request |
| **Fair** | A public server has `RATE_LIMIT` on. A 429 says when to come back, and no visitor can slow down the others | `npm test` |
| **Up** | 99.5% of each month, which is at most 3.6 hours down | The check from outside. It runs too rarely to prove this: [#51](https://github.com/MalachiThorne/openptcg/issues/51) |
| **Back quickly** | A release that does not work is put back within 10 minutes | The release itself |
| **Fresh prices** | Looked for every 6 hours, never older than 3 days | The check from outside |
| **Right prices** | No price rather than another card's price. Broken numbers from a shop are not passed on | `npm test`, and reports |
| **Complete** | New sets within a week of their release | The weekly card update |

## Good manners

- **Sources:** we follow the rules of every site the data comes from, ask slowly, say who we are, and name them in the README. If one asks us to stop, we stop.
- **Rights:** card texts, names and pictures are not ours. We store no pictures, and say that this is not an official project.
- **Visitors:** no address is ever stored, no account is needed, and nothing about them is sold or passed on.
- **Security:** nothing that runs in production comes from a package. Secrets are never in the repository. A security problem is reported in private and answered within a week ([#58](https://github.com/MalachiThorne/openptcg/issues/58)).
- **Contributors:** a first answer to an issue or pull request within a week.

## Before a release

1. CI is green. `npm run check` tells you beforehand.
2. The full load test passed since the last change to how requests are answered.
3. No open issue says that prices or cards are wrong for more than 1 in 100 cards.
4. The version before can be put back.

## Results

On an ordinary laptop (AMD Ryzen 7 7735HS, Linux in WSL 2). The server had two of its 16 threads, which share one core. They are faster than those of the free Oracle server, where this has not been measured. "Busy" is the share of one thread, so both programs together can reach 200%.

Five minutes:

| Date | People in 5 minutes | Requests that reached us | p50 | p95 | p99 | Wrong | Not sent | API busy | Caddy busy |
|---|---|---|---|---|---|---|---|---|---|
| 2027-01-01 | 1 million, plain HTTP | 1,016,829 | 0.3 ms | 4.8 ms | 39 ms | 0 | 10 | | |
| 2027-01-01 | 1 million, `--cloudflare` | 80,603 | 1.7 ms | 5.4 ms | 46 ms | 0 | 0 | 36% | 17% |

The same pace for 45 seconds, where the slow start weighs more:

| Date | People in 5 minutes | p50 | p95 | p99 | Wrong | Not sent | API busy | Caddy busy | |
|---|---|---|---|---|---|---|---|---|---|
| 2027-01-01 | 1 million, plain HTTP | 0.3 ms | 6.7 ms | 33 ms | 0 | 0 | 79% | | passed |
| 2027-01-01 | 400,000, `--https` | 3.6 ms | 64 ms | 146 ms | 0 | 0 | 42% | 106% | passed |
| 2027-01-01 | 500,000, `--https` | 9.0 ms | 132 ms | 237 ms | 0 | 78 | 46% | 122% | failed |
| 2027-01-01 | 800,000, `--cloudflare COPIES=off` | 1.0 ms | 23 ms | 85 ms | 0 | 227 | 62% | 78% | failed, only for what was not sent |
| 2027-01-01 | 1 million, `--cloudflare COPIES=off` | 2.3 ms | 68 ms | 142 ms | 0 | 611 | 70% | 87% | failed |
