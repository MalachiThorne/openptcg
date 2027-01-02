/**
 * Asks two servers the same questions and lists every difference in their answers, byte by byte. This proves that the Go version answers as this one does.
 * Usage: npm run compare -- http://localhost:3001 http://localhost:3002            about 120,000 questions, in less than five minutes
 *        npm run compare -- http://localhost:3001 http://localhost:3002 orderBy    only questions with "orderBy" in them
 *        npm run compare -- cards                                                  without servers: every card, set and shop link as both versions load them. Needs Go, and the cards of `npm run data`
 * Start both servers on this computer with the same settings, the same VERSION and a PRICES_DIR of their own, which `node scripts/compare-prices.ts <folder> <folder>` fills with the same prices for both, and also with:
 *        PUBLIC_URL=https://cards.example HISTORY=on PRICES=off RATE_LIMIT=0 MAX_VISITOR_MS=0 MAX_SEARCH_MS=10000
 *        TZ=Etc/GMT+12 before 11:00 UTC, and TZ=Etc/GMT-14 after that, also for this program. There it is another day than in UTC now, and only then does a server show that it counts days in its own time zone.
 *        Git Bash on Windows keeps TZ for itself, so set it in PowerShell there: $env:TZ='Etc/GMT+12'
 *        Go ignores TZ on Windows, so there this cannot be seen of a Go server. Its own test with a fixed clock has to hold it: issue #116.
 * As long as one of them cannot do prices yet: start both without the two files and with HISTORY=off, and add --without-prices. The result then says what was left out.
 * The first server says what there is to ask for, and scripts/compare-questions.ts makes the questions. They are the same each time. All differences go into compare.log.
 * A difference that is meant to be stands in scripts/compare-accepted.txt, with both values and the reason. `npm run compare-mistakes` shows that mistakes are found.
 * It cannot see what one answer does not show. These have tests of their own, which `npm run judge` runs for any server:
 *        limits for each visitor, and X-Forwarded-For sent twice, where the last address has to count: test/limits.test.ts and issue #110
 *        slow and stalled visitors, many questions in a row on one connection, the polite stop, and errors of our own: test/server.test.ts, limits, reliability
 *        a search that takes too long: test/limits.test.ts. Past prices that are still yesterday's after midnight, because the finished answer was kept: TestWhichAnswersAreKept in internal/server
 *        downloads of prices, saving the history, and the numbers about use: test/downloads.test.ts, reliability
 *        what the server does with other settings: for IMAGE_SOURCE=tcgdex start both with it and ask for "GET /v2/cards/". JAPANESE=off is in test/server.test.ts
 */
import { spawnSync } from 'node:child_process'
import { lookup } from 'node:dns/promises'
import { readFile, writeFile } from 'node:fs/promises'
import { Agent, request } from 'node:http'
import { connect, type Socket } from 'node:net'
import { networkInterfaces } from 'node:os'
import { gunzipSync } from 'node:zlib'
import { allQuestions, usual, type Question, type Usual } from './compare-questions.ts'

/** `parts` has the status line and each header. `failed` is set when no answer came. */
type Answer = { parts: Map<string, string>; body: Buffer; failed?: string }
export type Difference = { question: string; part: string; one: string; other: string }
/** One of the two servers, and how often it closed a connection instead of answering: after the connection had been quiet for long, which is allowed, or at any other time. */
type Server = { url: URL; quiet: number; dropped: number; /** After how long without a question closing a connection is allowed. */ quietMs: number }
const serverAt = (url: URL, quietMs = QUIET_MS): Server => ({ url, quiet: 0, dropped: 0, quietMs })

// Asking.

/** These belong to the connection or the moment, not to the answer. */
const IGNORED = /^(date|connection|keep-alive|ratelimit-.*)$/
const LONGEST_MS = 30_000
const agent = new Agent({ keepAlive: true })
/** When each connection last brought an answer. */
const lastUsed = new WeakMap<Socket, number>()
/** Our server closes a connection that was quiet for five seconds. That can happen in the very moment it is used again, and every app then asks once more. */
const QUIET_MS = 4500

/** Header names count without capitals. A header that is there twice stays two lines. */
function partsOf(status: string, headers: Iterable<[string, string]>): Map<string, string> {
  const parts = new Map([['status', status]])
  for (const [name, value] of headers) {
    const key = name.toLowerCase()
    if (!IGNORED.test(key)) parts.set(key, parts.has(key) ? `${parts.get(key)}\n${value}` : value)
  }
  return parts
}
const failure = (failed: string): Answer => ({ parts: new Map([['status', failed]]), body: Buffer.alloc(0), failed })

async function askUsual(server: Server, question: Usual): Promise<Answer> {
  let { headers } = question
  if (JSON.stringify(headers).includes('tag}')) {
    const { parts } = await askOnce(server, { ...question, headers: Object.fromEntries(Object.entries(headers).filter(([name]) => name !== 'if-none-match')) }), etag = parts.get('etag') ?? '"none"'
    const fill = (value: string) => value.replace('{etag}', etag).replace('{tag}', etag.replace('W/', ''))
    headers = Object.fromEntries(Object.entries(headers).map(([name, value]) => [name, Array.isArray(value) ? value.map(fill) : fill(value)]))
  }
  return askOnce(server, { ...question, headers })
}
function askOnce(server: Server, { method, path, headers }: Usual, again = false): Promise<Answer> {
  return new Promise((resolve) => {
    let connection: Socket | undefined, quiet = 0, begun = false
    // Both get the same Host, so that an answer cannot depend on the port. Letters go out as the UTF-8 bytes that apps send.
    const asked = request({ host: server.url.hostname, port: server.url.port, method, path: Buffer.from(path).toString('latin1'), headers: { host: 'localhost', ...headers }, agent: again ? false : agent, signal: AbortSignal.timeout(LONGEST_MS) }, (incoming) => {
      const chunks: Buffer[] = [], { rawHeaders } = incoming
      begun = true
      incoming.on('data', (chunk) => chunks.push(chunk)).on('error', (error) => { server.dropped++; resolve(failure(`the answer broke off: ${error.message}`)) }).on('end', () => {
        if (connection) lastUsed.set(connection, performance.now())
        resolve({ parts: partsOf(`HTTP/${incoming.httpVersion} ${incoming.statusCode} ${incoming.statusMessage}`, rawHeaders.flatMap((name, i): [string, string][] => (i % 2 ? [] : [[name, rawHeaders[i + 1]!]]))), body: Buffer.concat(chunks) })
      })
    }).on('socket', (socket) => { connection = socket; quiet = performance.now() - (lastUsed.get(socket) ?? Infinity) }).on('error', (error: NodeJS.ErrnoException) => {
      if (begun) return
      const closed = error.code === 'ECONNRESET' || error.code === 'EPIPE' || error.code === 'ECONNABORTED'
      if (closed && quiet > server.quietMs && !again) { server.quiet++; askOnce(server, { method, path, headers } as Usual, true).then(resolve); return }
      if (closed) server.dropped++
      // In any other moment this is what an app sees of a server that crashed over the question, and asking again would hide it.
      resolve(failure(closed ? 'no answer: the connection was closed' : `no answer: ${error.name === 'AbortError' || error.name === 'TimeoutError' ? `nothing came within ${LONGEST_MS / 1000} s` : error.code ?? error.message}`))
    })
    asked.end()
  })
}

/** The answers to several questions on one connection. The parts of the later ones say so in front. `heads` says which question was HEAD, whose answer has a length but no content. */
function answersIn(all: Buffer, heads: readonly boolean[]): { parts: Map<string, string>; body: Buffer } {
  const parts = new Map<string, string>(), bodies: Buffer[] = []
  for (let nth = 0, final = 0; all.length; nth++) {
    const end = all.indexOf('\r\n\r\n'), [status = '', ...lines] = all.subarray(0, end < 0 ? all.length : end).toString('latin1').split('\r\n')
    const own = partsOf(status, lines.map((line): [string, string] => { const at = line.indexOf(':'); return [line.slice(0, at), line.slice(at + 1).trim()] }))
    for (const [name, value] of own) parts.set(nth ? `answer ${nth + 1}: ${name}` : name, value)
    // Node's own refusals have no content and say so as the end of a content in pieces.
    const nothing = own.get('transfer-encoding') === 'chunked' && all.subarray(end + 4, end + 9).toString('latin1') === '0\r\n\r\n' ? 5 : 0
    const rest = end < 0 ? Buffer.alloc(0) : all.subarray(end + 4 + nothing), passing = / 1\d\d/.test(status.slice(8, 12))
    const length = passing || heads[final] ? 0 : Number(own.get('content-length') ?? 0)
    if (!passing) final++
    // Whatever does not begin like another answer belongs to this one, also when its length says otherwise.
    const next = rest.subarray(length, length + 5).toString('latin1') === 'HTTP/' ? length : rest.length
    bodies.push(rest.subarray(0, next))
    all = rest.subarray(next)
  }
  return { parts, body: Buffer.concat(bodies) }
}
function askRaw(server: Server, { bytes, maySayNothing }: Extract<Question, { kind: 'raw' }>): Promise<Answer> {
  return new Promise((resolve) => {
    const chunks: Buffer[] = []
    let afterwards = 'closed', connected = false
    const socket = connect(Number(server.url.port || 80), hostOf(server.url), () => { connected = true; socket.write(bytes) })
    socket.setTimeout(4000, () => { afterwards = 'left open'; socket.destroy() })
    socket.on('data', (chunk) => chunks.push(chunk)).on('error', (error: NodeJS.ErrnoException) => { afterwards = `closed with ${error.code}` }).on('close', () => {
      if (!chunks.length && !(connected && maySayNothing)) { resolve(failure(`no answer: ${afterwards}`)); return }
      const { parts, body } = answersIn(Buffer.concat(chunks), [...bytes.toString('latin1').matchAll(/^([A-Za-z]+) \S+ HTTP\//gm)].map(([, method]) => method === 'HEAD'))
      resolve({ parts: parts.set('the connection afterwards', afterwards), body })
    })
  })
}
const ask = (server: Server, question: Question) => (question.kind === 'raw' ? askRaw(server, question) : askUsual(server, question))

// Comparing.

/** Two programs pack the same text into different bytes, so the text is compared. */
function unpacked({ parts, body }: Answer): Buffer {
  if (parts.get('content-encoding') !== 'gzip' || !body.length) return body
  try { return gunzipSync(body) } catch { return body }
}
/** A difference as it is shown, and both values in full, for the list of accepted ones. */
type Found = Difference & { values: readonly [string, string] }
function differencesIn({ name: question }: Question, one: Answer, other: Answer): Found[] {
  // Without an answer there is nothing that could be the same.
  if (one.failed !== undefined || other.failed !== undefined) { const values = [one, other].map(({ parts }) => parts.get('status')!) as [string, string]; return [{ question, part: 'status', one: values[0], other: values[1], values }] }
  const found: Found[] = []
  for (const part of new Set([...one.parts.keys(), ...other.parts.keys()])) {
    const [a, b] = [one, other].map(({ parts }) => parts.get(part) ?? '(not there)') as [string, string]
    if (a !== b) found.push({ question, part, one: a, other: b, values: [a, b] })
  }
  if (!one.body.equals(other.body)) {
    const a = unpacked(one), b = unpacked(other)
    if (!a.equals(b)) {
      let at = 0
      while (at < a.length && a[at] === b[at]) at++
      const from = Math.max(0, at - 30), near = (body: Buffer) => `${body.length} bytes, from byte ${from}: ${body.subarray(from, at + 50).toString()}`
      found.push({ question, part: 'content', one: near(a), other: near(b), values: [a.toString() || '(empty)', b.toString() || '(empty)'] })
    }
  }
  return found
}

/** Two programs also pack the same text into a different number of bytes. That is fine as long as each header says how many there really are. After HEAD, that is how many GET brings. */
async function onlyPackedOtherwise(servers: readonly [Server, Server], question: Question, answers: readonly [Answer, Answer]): Promise<boolean> {
  if (answers.some(({ parts }) => parts.get('content-encoding') !== 'gzip')) return false
  const head = question.kind === 'usual' && question.method === 'HEAD'
  const whole = await Promise.all(answers.map((answer, i) => (head ? ask(servers[i]!, { ...question, method: 'GET' }) : answer)))
  return answers.every(({ parts }, i) => parts.get('content-length') === String(whole[i]!.body.length)) && unpacked(whole[0]!).equals(unpacked(whole[1]!))
}

type Accepted = { line: string; fits: (found: Found) => boolean }
/** Each line names both values, or a second mistake in the same place would hide behind the first. */
export function readAccepted(file: string): Accepted[] {
  const pattern = (text: string) => new RegExp(`^${text.split(/(?<!\\)\*/).map((piece) => piece.replaceAll('\\*', '*').replace(/[\\^$.*+?()[\]{}|]/g, '\\$&')).join('.*')}$`, 's')
  return file.split(/\r?\n/).filter((line) => line.trim() && !line.startsWith('#')).map((line) => {
    const [values = '', reason = ''] = line.split(' BECAUSE '), [part, question, one, other, ...more] = values.split(' | ')
    if (!part || !question || !one || !other || more.length || reason.trim().length < 10) throw new Error(`scripts/compare-accepted.txt has a line that is not "part | question | first server | second server BECAUSE reason": ${line}`)
    if ([one, other].some((value) => /^\**$/.test(value) || (part === 'content' && value.includes('*')))) throw new Error(`scripts/compare-accepted.txt has a line that accepts any value, which hides mistakes. For "content", write all of both: ${line}`)
    const [whose, first, second] = [question, one, other].map(pattern) as [RegExp, RegExp, RegExp]
    return { line, fits: (found) => found.part === part && whose.test(found.question) && first.test(found.values[0]) && second.test(found.values[1]) }
  })
}

export type Result = {
  differences: Difference[]
  /** The accepted differences that never appeared. */
  unused: string[]
  /** How many answers of the first server had each status, and how many had past prices of each shop in them. */
  statuses: Map<string, number>; pastPrices: Record<'tcgplayer' | 'cardmarket', number>
  quiet: [number, number]; dropped: [number, number]
}
/** Asks both servers everything, a few questions at a time. */
export async function compare(urls: readonly [URL, URL], questions: readonly Question[], accepted: readonly Accepted[], quietMs?: number): Promise<Result> {
  const servers = urls.map((url) => serverAt(url, quietMs)) as [Server, Server]
  const differences: Difference[][] = questions.map(() => []), used = new Set<Accepted>(), statuses = new Map<string, number>()
  // Slow questions stand together in the list. Mixed, they do not hold all the others up. 7919 is a prime number, so each question gets its turn once.
  const step = questions.length % 7919 === 0 ? 1 : 7919
  const pastPrices = { tcgplayer: 0, cardmarket: 0 }
  let next = 0
  await Promise.all(Array.from({ length: 12 }, async () => {
    while (next < questions.length) {
      const i = (next++ * step) % questions.length, question = questions[i]!
      const [one, other] = await Promise.all([ask(servers[0], question), ask(servers[1], question)])
      const status = one.failed ?? /^HTTP\/\S+ (\d+)/.exec(one.parts.get('status') ?? '')?.[1] ?? 'not HTTP'
      statuses.set(status, (statuses.get(status) ?? 0) + 1)
      if (question.kind === 'usual' && /^\/v2\/cards\/[^/]+\/prices/.test(question.path)) for (const [, shop] of one.body.toString().matchAll(/"(tcgplayer|cardmarket)":\{"currency":"[A-Z]+","prices":\{"/g)) pastPrices[shop as keyof typeof pastPrices]++
      let found = differencesIn(question, one, other)
      if (found.some(({ part }) => part === 'content-length') && await onlyPackedOtherwise(servers, question, [one, other])) found = found.filter(({ part }) => part !== 'content-length')
      differences[i] = found.filter((found) => {
        const reasons = accepted.filter(({ fits }) => fits(found))
        for (const reason of reasons) used.add(reason)
        return reasons.length === 0
      }).map(({ values: _, ...difference }) => difference)
    }
  }))
  const both = (what: 'quiet' | 'dropped'): [number, number] => [servers[0][what], servers[1][what]]
  return { differences: differences.flat(), unused: accepted.filter((reason) => !used.has(reason)).map(({ line }) => line), statuses, pastPrices, quiet: both('quiet'), dropped: both('dropped') }
}

/** Gives the JSON of an address of this server. */
export const readFrom = (url: URL) => async (path: string): Promise<any> => {
  const { body, failed, parts } = await askOnce(serverAt(url), usual(path)), status = failed ?? parts.get('status')!
  if (!/ 200( |$)/.test(status)) throw new Error(`${url.origin}${path} is needed to know what to ask, but: ${status}`)
  return JSON.parse(body.toString())
}

const hostOf = (url: URL) => url.hostname.replace(/^\[|\]$/g, '')
/** This computer has many names, and a server compared with itself has no difference. */
async function placeOf(url: URL): Promise<string> {
  const { address } = await lookup(hostOf(url)), ours = Object.values(networkInterfaces()).flatMap((list) => list ?? []).map((one) => one.address)
  return `${/^(127\.|::1$|::ffff:127\.|0\.0\.0\.0$|::$)/.test(address) || ours.includes(address) ? 'here' : address}:${url.port || 80}`
}
/** A time zone in which it is another day than in UTC, and stays so for the next hour. */
export const zoneWithAnotherDay = (now = new Date()) => (now.getUTCHours() < 11 ? 'Etc/GMT+12' : 'Etc/GMT-14')
/** Whether the servers could hide that they count days in their own time zone. What zone they have cannot be asked, so this looks at the one of this program. */
export const sameDayAsUtc = (now = new Date()) => now.getDate() === now.getUTCDate()
/** What would make every answer different, or leave a part of the questions without a real answer, is said before the first question. */
export async function checkSettings(urls: readonly [URL, URL], withoutPrices = false): Promise<void> {
  if (urls.some(({ protocol }) => protocol !== 'http:')) throw new Error('Both addresses have to begin with http://. So many questions are only for servers of your own, on this computer')
  if (await placeOf(urls[0]) === await placeOf(urls[1])) throw new Error('Both addresses are the same server, and that has no difference to itself')
  const links = await Promise.all(urls.map(async (url) => {
    const read = readFrom(url), { history, prices, japanese } = await read('/health')
    if (!withoutPrices && !history) throw new Error(`${url.origin} has no price history. Start it with HISTORY=on`)
    for (const shop of ['tcgplayer', 'cardmarket']) if (!withoutPrices && !prices?.[shop]?.updatedAt) throw new Error(`${url.origin} has no prices from ${shop}. Put a prices.json into its PRICES_DIR`)
    if (!japanese) throw new Error(`${url.origin} has no Japanese cards. Start it without JAPANESE=off`)
    const { parts } = await askOnce(serverAt(url), usual('/v2/types'))
    // The RateLimit headers themselves are not compared, but without them nothing has to be exposed.
    if (/ratelimit/i.test(parts.get('access-control-expose-headers') ?? '')) throw new Error(`${url.origin} limits its visitors. Start it with RATE_LIMIT=0 MAX_VISITOR_MS=0`)
    return /"url":"(.+?)\/prices\//.exec(JSON.stringify(await read('/v2/cards?q=tcgplayer.url:http*%20OR%20cardmarket.url:http*&pageSize=1&select=tcgplayer.url,cardmarket.url')))?.[1]
  }))
  // When only one has links, that is for the comparison to show.
  if (links[0] && links[1] && links[0] !== links[1]) throw new Error(`The links to the shops differ on every card: ${links.join(' and ')}. Start both servers with the same PUBLIC_URL`)
}

const show = ({ question, part, one, other }: Difference) => `${question}\n    ${part}\n      1: ${one}\n      2: ${other}`

/** The test that runs with the others on every pull request, but always anew, and it says what it compared. */
function compareCards(): void {
  const test = 'TestEveryCardAsNodeHasIt'
  const { status, error, stdout } = spawnSync(process.env.GO || 'go', ['test', './internal/cards', '-run', `^${test}$`, '-count=1', '-v'], { cwd: new URL('..', import.meta.url), stdio: ['ignore', 'pipe', 'inherit'], encoding: 'utf8' })
  if (error) throw new Error(`Go does not run, and the cards of the Go version need it: https://go.dev/dl. GO can name the program when it is not on the PATH. ${error.message}`)
  process.stdout.write(stdout)
  // Go is also content when there is no test with this name.
  if (status === 0 && !stdout.includes(`--- PASS: ${test} `)) throw new Error(`Nothing was compared, because ${test} did not run. It belongs in internal/cards/golden_test.go`)
  process.exitCode = status ?? 1
}

if (import.meta.main && process.argv[2] === 'cards') compareCards()
else if (import.meta.main) {
  const NO_PRICES = '--without-prices', [first, second, ...words] = process.argv.slice(2).filter((word) => word !== NO_PRICES), wanted = words.join(' '), withoutPrices = process.argv.includes(NO_PRICES)
  if (!first || !second) throw new Error('Usage: npm run compare -- <address> <address>. The beginning of scripts/compare.ts says how to start the two servers')
  const servers = [new URL(first), new URL(second)] as const
  // A part of the questions is for finding one difference, and says nothing about the rest anyway.
  if (!wanted && !withoutPrices && sameDayAsUtc()) throw new Error(`Here it is the same day as in UTC, so a server that counts days in its own time zone would not be noticed. Start both servers and this program with TZ=${zoneWithAnotherDay()}${process.platform === 'win32' ? ', from PowerShell, because Git Bash does not pass it on' : ''}`)
  await checkSettings(servers, withoutPrices)
  const started = performance.now(), seconds = () => Math.round((performance.now() - started) / 1000)
  const questions = (await allQuestions(readFrom(servers[0]))).filter(({ name }) => name.includes(wanted))
  if (!questions.length) throw new Error(`No question has "${wanted}" in it`)
  console.log(`${questions.length} questions (ready after ${seconds()} s)`)
  const accepted = readAccepted(await readFile(new URL('compare-accepted.txt', import.meta.url), 'utf8'))
  const { differences, unused, statuses, pastPrices, quiet, dropped } = await compare(servers, questions, accepted)
  agent.destroy()
  await writeFile(new URL('../compare.log', import.meta.url), differences.map(show).join('\n') + '\n')
  const SHOWN = 20, problems: string[] = []
  for (const difference of differences.slice(0, SHOWN)) console.log(show(difference))
  if (differences.length > SHOWN) console.log(`... and ${differences.length - SHOWN} more, all of them in compare.log`)
  console.log(`Answers of the first server: ${[...statuses].sort(([a], [b]) => a.localeCompare(b)).map(([status, count]) => `${count} times ${status}`).join(', ')}. Past prices of TCGplayer were in ${pastPrices.tcgplayer}, those of Cardmarket in ${pastPrices.cardmarket}.`)
  console.log(`Connections closed after a long silence, and asked once more: ${quiet.join(' and ')}. Closed instead of an answer: ${dropped.join(' and ')}.`)
  if (dropped.some(Boolean)) problems.push('A server closed connections instead of answering. That is what it does when our own code crashes.')
  // Only the whole list of questions can say that something is missing.
  if (!wanted) {
    for (const [shop, count] of Object.entries(pastPrices)) if (!count && !withoutPrices) problems.push(`No answer had past prices of ${shop} in it, so they were not compared. Fill both PRICES_DIR with scripts/compare-prices.ts.`)
    // Two servers of the same kind need none of the accepted differences, and then the list is not about them.
    if (unused.length === accepted.length) { if (accepted.length) console.log(`None of the ${accepted.length} accepted differences appeared, as with two servers of the same kind.`) }
    else for (const line of unused) problems.push(`This accepted difference never appeared, so take it out of scripts/compare-accepted.txt: ${line}`)
  }
  for (const problem of problems) console.log(problem)
  if (process.platform === 'win32' && !withoutPrices) console.log('On Windows a Go server ignores TZ, so this cannot show whether it counts days in UTC.')
  if (withoutPrices) console.log('Prices and past prices were left out. This says nothing about them.')
  const answers = new Set(differences.map(({ question }) => question)).size
  console.log(differences.length ? `${differences.length} differences in the answers to ${answers} of ${questions.length} questions (${seconds()} s).` : `No difference in ${questions.length} questions (${seconds()} s).`)
  if (differences.length || problems.length) process.exitCode = 1
}
