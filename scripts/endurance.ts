/**
 * Keeps a server busy for a while and checks that its memory and the number of things it has open stop growing. A leak too small for one minute shows in an hour.
 * Usage: npm run endurance                  one minute
 *        npm run endurance -- MINUTES=60    as long as you like
 * The visitors search, page, open cards, ask for what they already have, make mistakes and hang up, while new prices arrive every two seconds.
 */
import { Agent, request, type IncomingMessage } from 'node:http'
import { connect, type Socket } from 'node:net'
import { setTimeout as sleep } from 'node:timers/promises'
import { start, type Usage } from '../test/server.ts'

const given = process.argv.slice(2), minutes = Number(/^MINUTES=(\d+(?:\.\d+)?)$/.exec(given[0] ?? 'MINUTES=1')?.[1])
if (given.length > 1 || !(minutes > 0)) throw new Error('Usage: npm run endurance -- MINUTES=60')
// From outside only all of a program's memory can be seen, which goes up and down more.
const VISITORS = 4, MOST_MB = process.env.SERVER_COMMAND ? 30 : 5, MOST_OPEN = 5

const closing: (() => unknown)[] = []
// Little room for finished answers, so that it is full long before the first measurement counts.
const server = await start({ after: (close) => { closing.push(close as () => unknown) } }, { FAKE_SHOPS: 'good', FAKE_HOURS: '2000', HISTORY: 'on', METRICS_PORT: '0', ANSWER_MEMORY_MB: '8', RATE_LIMIT: '100000', MAX_VISITOR_MS: '0', CLIENT_IP_HEADER: 'X-Forwarded-For' })
await server.until(/Prices updated/)
const random = (most: number) => Math.floor(Math.random() * most), pick = <T>(list: readonly T[]) => list[random(list.length)]!
const NAMES = ['pikachu', 'charizard', 'mew', 'eevee', 'energy', 'professor', 'gx', 'vmax']
const ASK: (() => string)[] = [
  () => `/v2/cards/base1-${random(110)}`, () => `/v2/cards/sv3-${random(230)}`, () => `/v2/cards?page=${random(90) + 1}`, () => `/v1/cards?name=${pick(NAMES)}&pageSize=${random(200) + 1}`,
  () => `/v2/cards?q=name:${pick(NAMES)} hp:[${random(30) * 10} TO *]&orderBy=${pick(['name', '-hp', 'set.releaseDate,number'])}`, () => `/v2/cards?q=attacks.text:${pick(NAMES)}*${random(1000)}`,
  () => `/v2/sets?select=id,name&page=${random(5)}`, () => '/v2/cards/sv3-125/prices', () => `/ja/v2/cards?page=${random(40) + 1}`, () => `/v2/nothing/${random(1e9)}`, () => `/v2/cards?q=broken${random(1e9)}:(`, () => `/v2/cards?nothing${random(1e9)}=x&pageSize=3`,
]
const agent = new Agent({ keepAlive: true })
/** When each connection last brought an answer. */
const lastUsed = new WeakMap<Socket, number>()
const QUIET_MS = 4500
/**
 * One answer, read to its end. The server closes a connection that was quiet for five seconds, and that can happen in the very moment somebody asks again.
 * Every app then asks once more, and so does this. On a new or a busy connection, or in the middle of an answer, the same would be a fault of the server and is not tried again.
 */
function ask(path: string, headers: Record<string, string>, last = false): Promise<{ status: number; tag: string | undefined }> {
  return new Promise((resolve, reject) => {
    let answer: IncomingMessage | undefined, connection: Socket | undefined, quiet = 0
    const asked = request({ host: '127.0.0.1', port: server.port, path: encodeURI(path), headers, agent }, (incoming) => {
      answer = incoming
      incoming.on('error', reject).on('end', () => { lastUsed.set(connection!, performance.now()); resolve({ status: incoming.statusCode!, tag: incoming.headers.etag }) }).resume()
    }).on('socket', (socket) => { connection = socket; quiet = performance.now() - (lastUsed.get(socket) ?? Infinity) }).on('error', (error: NodeJS.ErrnoException) => {
      if (error.code === 'ECONNRESET' && quiet > QUIET_MS && !answer && !last) { repeated++; ask(path, headers, true).then(resolve, reject) } else reject(error)
    })
    asked.end()
  })
}
let answers = 0, repeated = 0, asking = true
const surprises = new Map<string, number>()
async function visitor(): Promise<void> {
  const tags = new Map<string, string>()
  while (asking) {
    const path = pick(ASK)(), headers: Record<string, string> = { 'X-Forwarded-For': `203.0.113.${random(250)}`, 'Accept-Encoding': 'gzip', ...(tags.has(path) && { 'If-None-Match': tags.get(path)! }) }
    if (random(50) === 0) {
      const socket = connect(server.port, '127.0.0.1', () => { socket.write(`GET ${encodeURI(path)} HTTP/1.1\r\nHost: a\r\n\r\n`); setTimeout(() => socket.destroy(), random(20)) }).on('error', () => {})
      continue
    }
    const answer = await ask(path, headers).catch((error: Error) => error)
    if (answer instanceof Error || answer.status >= 500) { const what = answer instanceof Error ? String(answer) : String(answer.status); surprises.set(what, (surprises.get(what) ?? 0) + 1); continue }
    if (answer.tag && tags.size < 100) tags.set(path, answer.tag)
    answers++
    await sleep(random(10))
  }
}

const seen: Usage[] = []
const visitors = Array.from({ length: VISITORS }, visitor)
const ends = performance.now() + minutes * 60_000, pause = Math.max(1000, minutes * 60_000 / 60)
try {
  while (performance.now() < ends) { await sleep(pause); seen.push(await server.usage()) }
} finally {
  asking = false
  await Promise.all(visitors)
  agent.destroy()
  for (const close of closing) await close()
}

/** The middle one, because a single reading can fall on a busy moment. */
const middle = (list: readonly Usage[], what: keyof Usage) => list.map((usage) => usage[what]).toSorted((a, b) => a - b)[Math.floor(list.length / 2)]!
const third = Math.floor(seen.length / 3), early = seen.slice(third, 2 * third), late = seen.slice(2 * third)
const memory = [early, late].map((part) => middle(part, 'memory') / 1024 / 1024), open = [early, late].map((part) => middle(part, 'open'))
console.log(`${answers} answers in ${minutes} minutes. Memory ${memory.map((mb) => mb.toFixed(1)).join(' to ')} MB and ${open.join(' to ')} things open, from the middle third to the last.${repeated ? ` ${repeated} asked again because a quiet connection had just been closed.` : ''}`)
const problems = [
  ...(memory[1]! - memory[0]! > MOST_MB ? [`Memory grew by more than ${MOST_MB} MB.`] : []),
  ...(open[1]! - open[0]! > MOST_OPEN ? [`More and more connections or files stay open.`] : []),
  ...[...surprises].map(([what, count]) => `${count} times: ${what}`),
]
if (problems.length) { console.error(problems.join('\n')); process.exitCode = 1 }
