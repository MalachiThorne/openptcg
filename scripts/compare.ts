/**
 * Asks two servers the same questions and lists every difference in their answers, byte by byte. This proves that the Go version answers as this one does.
 * Usage: npm run compare -- http://localhost:3001 http://localhost:3002            about 110,000 questions, in a few minutes
 *        npm run compare -- http://localhost:3001 http://localhost:3002 orderBy    only questions with "orderBy" in them
 * Start both servers on this computer with the same settings, the same VERSION and a PRICES_DIR of their own with the same files in it, and also with:
 *        PUBLIC_URL=https://cards.example PRICES=off RATE_LIMIT=0 MAX_VISITOR_MS=0 MAX_SEARCH_MS=10000
 * The first server says what there is to ask for. The made-up questions are the same each time. All differences go into compare.log.
 * A difference that is meant to be stands in scripts/compare-accepted.txt, with its reason.
 */
import { readFile, writeFile } from 'node:fs/promises'
import { Agent, request } from 'node:http'
import { connect } from 'node:net'
import { gunzipSync } from 'node:zlib'
import { api, exampleOf, paths, resolved } from '../e2e/contract.ts'

/** A proper request, or bytes that no proper app would send, sent as they are. `name` is what the lists show. */
export type Question = { name: string } & ({ kind: 'usual'; method: string; path: string; headers: Record<string, string> } | { kind: 'raw'; bytes: Buffer })
type Usual = Extract<Question, { kind: 'usual' }>
/** `parts` has the status line and each header. `failed` is set when no answer came. */
type Answer = { parts: Map<string, string>; body: Buffer; failed?: string }
export type Difference = { question: string; part: string; one: string; other: string }

const usual = (path: string, method = 'GET', headers: Record<string, string> = {}): Usual =>
  ({ kind: 'usual', method, path, headers, name: `${method} ${path}${Object.entries(headers).map(([name, value]) => ` with ${name}: ${value}`).join('')}` })

// What is asked.

/** The same numbers each time, so that a difference can be looked at again. */
function dice(seed: number) {
  const below = (end: number) => (seed = (seed * 48271) % 2147483647) % end
  return { below, pick: <T>(list: readonly T[]): T => list[below(list.length)]!, chance: (percent: number) => below(100) < percent }
}
type Dice = ReturnType<typeof dice>
type Item = Record<string, unknown>

/** Every field of these items with the values it has, also fields inside others, such as "attacks.damage". */
function fieldsOf(items: readonly Item[]): Map<string, string[]> {
  const fields = new Map<string, Set<string>>()
  const walk = (value: unknown, path: string) => {
    if (Array.isArray(value)) { for (const entry of value) walk(entry, path); return }
    if (path) { let values = fields.get(path); if (!values) fields.set(path, (values = new Set())); if (value !== null && typeof value !== 'object') values.add(String(value)) }
    if (value && typeof value === 'object') for (const [name, inner] of Object.entries(value)) walk(inner, path ? `${path}.${name}` : name)
  }
  walk(items, '')
  return new Map([...fields].map(([name, values]) => [name, [...values]]))
}

const quoted = (text: string) => `"${text.replace(/(["\\])/g, '\\$1')}"`
/** The same word as other people would type it: in other capitals, without its accents, or with accents that are characters of their own. */
const respelled = (text: string, { pick }: Dice) => pick([text.toUpperCase(), text.toLowerCase(), text.normalize('NFD').replace(/\p{M}/gu, ''), text.normalize('NFD'), text.normalize('NFKC'), text.replaceAll("'", '’')])
const bare = (text: string) => text.replace(/([\s()"[\]{}\\])/g, '\\$1')
/** What people search for most. Half of the made-up searches use these, the others any field. */
const POPULAR = ['name', 'set.id', 'set.name', 'types', 'subtypes', 'supertype', 'rarity', 'hp', 'number', 'artist', 'nationalPokedexNumbers', 'attacks.name', 'set.releaseDate']
const STRANGE = ['toString', '__proto__', 'constructor.name', 'nothing', 'name.length', 'set', 'attacks', 'Name']

/** One condition, such as `hp:[60 TO 120]`, made from what the cards really say. */
function condition(fields: Map<string, string[]>, names: readonly string[], luck: Dice): string {
  const { below, pick, chance } = luck
  const field = chance(3) ? pick(STRANGE) : pick(chance(50) ? names.filter((name) => POPULAR.includes(name)) : names)
  const values = fields.get(field)?.length ? fields.get(field)! : ['mew', '1']
  /** Words with accents are rare on cards, so they are looked for, or hardly any search would have one. */
  const unusual = chance(15) ? values.filter((text) => /[^\x00-\x7F]/.test(text)) : []
  const value = () => { const text = pick(unusual.length ? unusual : values).slice(0, 60); return chance(20) ? respelled(text, luck) : text }, word = () => pick(value().split(/\s+/)) || 'mew'
  const at = (text: string) => below(text.length) + 1
  const end = () => (chance(20) ? '*' : chance(50) ? quoted(value()) : bare(word()))
  return [
    () => `${field}:${bare(word())}`, () => `${field}:${quoted(value())}`, () => `!${field}:${quoted(value())}`,
    () => { const text = word(); return `${field}:${bare(text.slice(0, at(text)))}*` }, () => `${field}:*${bare(word().slice(-3))}`,
    () => { const text = word(), cut = at(text); return `${field}:${bare(text.slice(0, cut - 1))}?${bare(text.slice(cut))}` },
    () => `${field}:${pick(['[', '{'])}${end()} TO ${end()}${pick([']', '}'])}`, () => `${field}:${pick(['>', '>=', '<', '<='])}${bare(word())}`,
    () => `${field}:(${bare(word())} OR ${quoted(value())})`,
  ][below(9)]!()
}
function madeUpSearch(fields: Map<string, string[]>, names: readonly string[], luck: Dice): string {
  const { below, pick, chance } = luck
  let search = condition(fields, names, luck)
  for (let more = pick([0, 0, 1, 1, 2, 3]); more > 0; more--) {
    const next = `${chance(15) ? pick(['-', 'NOT ']) : ''}${condition(fields, names, luck)}`
    search = chance(20) ? `(${search}) ${pick(['AND', 'OR'])} ${next}` : `${search}${pick([' ', ' AND ', ' OR '])}${next}`
  }
  // Some are broken, because what counts as broken has to be the same too.
  if (chance(8)) search = search.slice(0, below(search.length + 1))
  if (chance(5)) { const at = below(search.length + 1); search = search.slice(0, at) + pick(['(', ')', '"', '[', ']', ':', '\\', '*', '-', '!', '　', '\uFEFF', 'é', 'バ']) + search.slice(at) }
  return search
}
/** Small, because every card is also compared on its own, and writing whole cards is most of the work of a search. */
const PAGE_SIZES = ['1', '2', '5', '10', '20'], ODD_NUMBERS = ['0', '-1', '', 'x', '1.5', '1e1', '0x10', ' 2', '9999', '9007199254740993']

/** One address with a made-up search, sorting, page and choice of fields. */
function madeUp(prefix: string, fields: Map<string, string[]>, names: readonly string[], luck: Dice): string {
  const { below, pick, chance } = luck, params: [string, string][] = []
  /** Spaces are written in two ways, %20 and +. */
  const addressOf = (all: [string, string][]) => `${prefix}?${all.map(([name, value]) => `${name}=${chance(20) ? new URLSearchParams([['', value]]).toString().slice(1) : encodeURIComponent(value)}`).join('&')}`
  // Half of them look only in one set. The server finds that set at once, and otherwise reads all cards, which would be nearly all the time of a comparison.
  const inSet = fields.has('set.id') && chance(50) ? `set.id:${bare(pick(fields.get('set.id')!))} ` : ''
  if (chance(95)) params.push(['q', inSet + madeUpSearch(fields, names, luck)])
  if (chance(35)) params.push(['orderBy', Array.from({ length: pick([1, 1, 2, 3]) }, () => pick(['', '', '-', '+']) + (chance(3) ? pick(STRANGE) : pick(names))).join(pick([',', ',', ', ']))])
  // Only the IDs, but of many cards: that shows best what was found and in which order.
  if (chance(60)) return addressOf([...params, ['select', 'id'], ['pageSize', '250']])
  if (chance(50)) params.push(['select', Array.from({ length: 1 + below(4) }, () => (chance(5) ? pick(STRANGE) : pick(names))).join(',')])
  if (chance(20)) params.push(['page', chance(10) ? pick(ODD_NUMBERS) : String(1 + below(4))])
  params.push(['pageSize', chance(5) ? pick(ODD_NUMBERS) : pick(PAGE_SIZES)])
  return addressOf(params)
}
/** The older addresses have a parameter for each field instead of a search language. */
function madeUpV1(name: string, fields: Map<string, string[]>, { below, pick, chance }: Dice): string {
  const all = [...fields.keys()].filter((field) => !field.includes('.')), special = ['contains', 'attackDamage', 'attackCost', 'attackName', 'attackText', 'abilityName', 'abilityText', 'abilityType']
  const params = Array.from({ length: pick([1, 1, 2, 3]) }, () => {
    const field = name === 'cards' && chance(25) ? pick(special) : pick(all), values = fields.get(field)?.length ? fields.get(field)! : ['30', 'Fire', 'coin', 'text']
    const value = () => (chance(15) ? pick(['gte', 'gt', 'lte', 'lt']) + below(200) : pick(values).slice(0, chance(50) ? 5 : 60))
    return [field, chance(20) ? value() + pick(['|', ',']) + value() : value()]
  })
  if (chance(20)) params.push(['page', chance(10) ? pick(ODD_NUMBERS) : String(1 + below(4))])
  params.push(['pageSize', chance(5) ? pick(ODD_NUMBERS) : pick(PAGE_SIZES)])
  return `/v1/${name}?${new URLSearchParams(params)}`
}

/** Pieces of addresses that programs read in different ways, from docs/go/experiments/address/js.mjs. */
const PIECES = ['/', '/', '//', '.', '..', '%2e', '%2E', '%2f', '%5C', '\\', '?', '&', '&', '=', '=', '+', ';', '#', '%', '%zz', '%4', 'a', 'v2', 'cards', 'q', 'é', 'Ã', '%C3%A9', '%C3', '%E3%81', '%E3%81%82', '%F0%9F%98%80', '%ED%A0%80', '%C0%AF', '%EF%BB%BF', '%00', '%0A', '%20', ':', '*', '"', "'", '<', '{', '|', '^', '`', '[', '~', '%25', '%2B', '%26', '%3D', '-', '1']
const STARTS = ['/v2/cards/base1-4', '/v2/cards?pageSize=2&q=name:mew', '/v2/sets', '/v1/cards?pageSize=2&name=mew', '/v1/sets/base1', '/ja/v2/sets', '/v2', '/', '/health', '/prices/tcgplayer/base1-4']
const oddAddress = ({ below, pick }: Dice) => pick(STARTS) + Array.from({ length: 1 + below(5) }, () => pick(PIECES)).join('')

/** Requests that a web server may answer before our own code sees them, from docs/go/experiments/http/ask.mjs. */
function rawQuestions(): Question[] {
  const get = (address: string, more = '', method = 'GET') => `${method} ${address} HTTP/1.1\r\nHost: x\r\n${more}Connection: close\r\n\r\n`, card = '/v2/cards/base1-4'
  return Object.entries({
    'one card': get(card), 'double slashes, slash at the end': get('/v2//cards/base1-4/'), 'dot segments': get('/x/../v2/cards/base1-4'), 'an escaped letter': get('/v2/cards/base1%2D4'),
    'an escaped slash in an ID': get('/v2/cards/a%2Fb'), 'a lone % in the path': get('/v2/cards/100%'), 'a lone % in q': get('/v2/cards?q=name:%&pageSize=1'), 'a semicolon in q': get('/v2/cards?q=name:mew;x&pageSize=1'),
    'bad UTF-8 in the path': get('/v2/cards/%FF'), 'raw é in q': get('/v2/cards?q=name:pokédex&pageSize=1&select=id'), backslash: get('/v2\\cards\\base1-4'), 'the address //': get('//'), 'a full address': get(`http://x${card}`),
    HEAD: get(card, '', 'HEAD'), OPTIONS: get('/v2/cards', '', 'OPTIONS'), POST: get('/v2/cards', '', 'POST'), 'POST elsewhere': get('/nothing', '', 'POST'), 'an unknown method': get('/v2/cards', '', 'FOO'),
    'unknown address': get('/nothing'), 'no Host': 'GET /v2/types HTTP/1.1\r\nConnection: close\r\n\r\n', 'HTTP/1.0': `GET ${card} HTTP/1.0\r\n\r\n`, 'not HTTP': 'hello\r\n\r\n', 'a bad header': get('/v2/types', 'a b: c\r\n'),
    '15 KB address': get(`/v2/cards?q=${'a'.repeat(15000)}`), '17 KB address': get(`/v2/cards?q=${'a'.repeat(17000)}`), '40 KB header': get('/v2/types', `X-A: ${'a'.repeat(40000)}\r\n`),
    'GET with a body': `${get(card, 'Content-Length: 3\r\n')}abc`, 'space in the address': get('/v2/cards?q=name:mr mime'),
  }).map(([name, text]) => ({ kind: 'raw', name: `raw request "${name}"`, bytes: Buffer.from(text) }))
}

/** Everything that is asked. `read` gets the JSON of an address from the first server. */
export async function allQuestions(read: (path: string) => Promise<any>): Promise<Question[]> {
  const luck = dice(7), asked: Question[] = []
  const add = (...addresses: string[]) => { for (const address of addresses) asked.push(usual(address)) }
  /** All items of a list. Its pages are questions too, and so is the one after the last. */
  const everything = async (path: string, key: string, size: number) => {
    const items: Item[] = []
    for (let page = 1, got = size; got === size; page++) {
      const address = `${path}?page=${page}&pageSize=${size}`, found = (await read(address))[key] as Item[]
      add(address); items.push(...found); got = found.length
      if (got < size) add(`${path}?page=${page + 1}&pageSize=${size}`)
    }
    return items
  }
  const japanese = (await read('/health')).japanese !== null, versions = japanese ? ['/v2', '/ja/v2'] : ['/v2']
  const lists = await Promise.all([
    ...versions.flatMap((version) => ['cards', 'sets'].map((name) => ({ path: `${version}/${name}`, key: 'data', id: 'id', size: 250 }))),
    ...['cards', 'sets'].map((name) => ({ path: `/v1/${name}`, key: name, id: name === 'sets' ? 'code' : 'id', size: 1000 })),
  ].map(async (list) => { const items = await everything(list.path, list.key, list.size), fields = fieldsOf(items); return { ...list, items, fields, names: [...fields.keys()] } }))

  for (const { path, items, id, names } of lists) {
    add(path, ...items.map((item) => `${path}/${encodeURIComponent(String(item[id]))}`))
    if (path.startsWith('/v1')) continue
    for (const field of names) for (const direction of ['', '-']) for (const page of [1, 1 + luck.below(Math.ceil(items.length / 250))]) add(`${path}?orderBy=${direction}${field}&select=id&pageSize=250&page=${page}`)
  }
  for (const name of ['types', 'subtypes', 'supertypes', 'rarities']) add(...[...versions, '/v1'].map((version) => `${version}/${name}`))

  const examples = new Set(paths.flatMap((path) => {
    const { parameters = [], responses } = api.paths[path]!.get, whole = exampleOf(path)
    return [whole, ...parameters.map((parameter) => resolved(parameter)).filter((parameter) => parameter.in === 'query').map(({ name, example }) => `${whole}?${name}=${encodeURIComponent(example ?? '')}`),
      ...Object.values(responses).flatMap((response) => Object.values(resolved(response).content?.['application/json'].examples ?? {})).map(({ summary }) => encodeURI(summary.slice('GET '.length)))]
  }))
  add(...examples)
  // The same questions in other ways: packed, without the content, by somebody who already has the answer, from a web page, through a network that keeps copies, or to change something.
  const ways: [method: string, headers: Record<string, string>][] = [
    ['GET', { 'accept-encoding': 'gzip' }], ['HEAD', {}], ['GET', { 'if-none-match': '*' }], ['HEAD', { 'accept-encoding': 'gzip' }], ['GET', { 'accept-encoding': 'br, gzip;q=0' }], ['GET', { 'if-none-match': 'W/"old", "older"' }], ['GET', { 'cdn-loop': 'cloudflare' }],
    ['OPTIONS', {}], ['OPTIONS', { origin: 'https://app.example', 'access-control-request-method': 'GET', 'access-control-request-headers': 'x-api-key' }], ['POST', {}], ['PUT', {}], ['DELETE', {}], ['PATCH', {}], ['TRACE', {}],
  ]
  for (const address of examples) for (const [method, headers] of ways) asked.push(usual(address, method, headers))

  const cards = lists[0]!.items.map((item) => encodeURIComponent(String(item.id)))
  cards.forEach((id, i) => {
    const [method, headers] = ways[i % 3]!
    asked.push(usual(`/v2/cards/${id}`, method, headers))
    if (i % 4 === 0) add(`/v2/cards/${id}/prices${luck.pick(['', '?days=7', '?days=3660', '?days=0'])}`, `/prices/${luck.pick(['tcgplayer', 'cardmarket'])}/${id}`)
  })

  // The older card search reads every card each time, so it gets fewer of them.
  const slow = lists.find(({ path }) => path === '/v1/cards')!, others = lists.filter((list) => list !== slow)
  for (let i = 0; i < 20_000; i++) {
    const list = luck.chance(6) ? slow : luck.pick(others)
    add(list.path.startsWith('/v1') ? madeUpV1(list.key, list.fields, luck) : madeUp(list.path, list.fields, list.names, luck))
  }
  for (let i = 0; i < 6_000; i++) add(oddAddress(luck))
  return [...asked, ...rawQuestions()]
}

// Asking.

/** These belong to the connection or the moment, not to the answer. */
const IGNORED = /^(date|connection|keep-alive|ratelimit-.*)$/
const LONGEST_MS = 30_000
const agent = new Agent({ keepAlive: true })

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

function askUsual(server: URL, question: Usual, again = false): Promise<Answer> {
  return new Promise((resolve) => {
    // Both get the same Host, so that an answer cannot depend on the port. Letters go out as the UTF-8 bytes that apps send.
    const asked = request({ host: server.hostname, port: server.port, method: question.method, path: Buffer.from(question.path).toString('latin1'), headers: { host: 'localhost', ...question.headers }, agent, signal: AbortSignal.timeout(LONGEST_MS) }, (incoming) => {
      const chunks: Buffer[] = [], { rawHeaders } = incoming
      incoming.on('data', (chunk) => chunks.push(chunk)).on('error', (error) => resolve(failure(`the answer broke off: ${error.message}`))).on('end', () => resolve({
        parts: partsOf(`HTTP/${incoming.httpVersion} ${incoming.statusCode} ${incoming.statusMessage}`, rawHeaders.flatMap((name, i): [string, string][] => (i % 2 ? [] : [[name, rawHeaders[i + 1]!]]))), body: Buffer.concat(chunks),
      }))
    }).on('error', (error: NodeJS.ErrnoException) => {
      // A server may close a quiet connection in the very moment it is used again. Every app then asks once more.
      if (asked.reusedSocket && error.code === 'ECONNRESET' && !again) askUsual(server, question, true).then(resolve)
      else resolve(failure(`no answer: ${error.name === 'AbortError' || error.name === 'TimeoutError' ? `nothing came within ${LONGEST_MS / 1000} s` : error.code ?? error.message}`))
    })
    asked.end()
  })
}

function askRaw(server: URL, { bytes }: Extract<Question, { kind: 'raw' }>): Promise<Answer> {
  return new Promise((resolve) => {
    const chunks: Buffer[] = []
    let afterwards = 'closed'
    const socket = connect(Number(server.port || 80), server.hostname.replace(/^\[|\]$/g, ''), () => socket.write(bytes))
    socket.setTimeout(4000, () => { afterwards = 'left open'; socket.destroy() })
    socket.on('data', (chunk) => chunks.push(chunk)).on('error', (error: NodeJS.ErrnoException) => { afterwards = `closed with ${error.code}` }).on('close', () => {
      const all = Buffer.concat(chunks), end = all.indexOf('\r\n\r\n'), [status = '', ...lines] = all.subarray(0, end < 0 ? all.length : end).toString('latin1').split('\r\n')
      const parts = partsOf(status || 'no answer', lines.map((line): [string, string] => { const at = line.indexOf(':'); return [line.slice(0, at), line.slice(at + 1).trim()] }))
      resolve({ parts: parts.set('the connection afterwards', afterwards), body: end < 0 ? Buffer.alloc(0) : all.subarray(end + 4) })
    })
  })
}
const ask = (server: URL, question: Question) => (question.kind === 'raw' ? askRaw(server, question) : askUsual(server, question))

// Comparing.

/** Two programs pack the same text into different bytes, so the text is compared. How long the packed text is, its header says. */
function unpacked({ parts, body }: Answer): Buffer {
  if (parts.get('content-encoding') !== 'gzip' || !body.length) return body
  try { return gunzipSync(body) } catch { return body }
}
function differencesIn({ name: question }: Question, one: Answer, other: Answer): Difference[] {
  // Without an answer there is nothing that could be the same.
  if (one.failed !== undefined && other.failed !== undefined) return [{ question, part: 'status', one: one.failed, other: other.failed }]
  const found: Difference[] = []
  for (const part of new Set([...one.parts.keys(), ...other.parts.keys()])) {
    const [a, b] = [one, other].map(({ parts }) => parts.get(part) ?? '(not there)') as [string, string]
    if (a !== b) found.push({ question, part, one: a, other: b })
  }
  if (!one.body.equals(other.body)) {
    const a = unpacked(one), b = unpacked(other)
    if (!a.equals(b)) {
      let at = 0
      while (at < a.length && a[at] === b[at]) at++
      const from = Math.max(0, at - 30), near = (body: Buffer) => `${body.length} bytes, from byte ${from}: ${body.subarray(from, at + 50).toString()}`
      found.push({ question, part: 'content', one: near(a), other: near(b) })
    }
  }
  return found
}

type Accepted = { line: string; fits: (difference: Difference) => boolean }
export function readAccepted(file: string): Accepted[] {
  return file.split(/\r?\n/).filter((line) => line.trim() && !line.startsWith('#')).map((line) => {
    const [, part, question, reason] = /^(.+?) \| (.+) BECAUSE (.+)$/.exec(line) ?? []
    if (!part || !question || reason!.trim().length < 10) throw new Error(`scripts/compare-accepted.txt has a line that is not "part | question BECAUSE reason": ${line}`)
    const pattern = new RegExp(`^${question.split('*').map((text) => text.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&')).join('.*')}$`, 's')
    return { line, fits: (difference) => difference.part === part && pattern.test(difference.question) }
  })
}

/** Asks both servers everything, a few questions at a time. `unused` are the accepted differences that never appeared. */
export async function compare(servers: readonly [URL, URL], questions: readonly Question[], accepted: readonly Accepted[]): Promise<{ differences: Difference[]; unused: string[] }> {
  const differences: Difference[][] = questions.map(() => []), used = new Set<Accepted>()
  // Slow questions stand together in the list. Mixed, they do not hold all the others up. 7919 is a prime number, so each question gets its turn once.
  const step = questions.length % 7919 === 0 ? 1 : 7919
  let next = 0
  await Promise.all(Array.from({ length: 12 }, async () => {
    while (next < questions.length) {
      const i = (next++ * step) % questions.length, question = questions[i]!
      const [one, other] = await Promise.all([ask(servers[0], question), ask(servers[1], question)])
      differences[i] = differencesIn(question, one, other).filter((difference) => {
        const reasons = accepted.filter(({ fits }) => fits(difference))
        for (const reason of reasons) used.add(reason)
        return reasons.length === 0
      })
    }
  }))
  return { differences: differences.flat(), unused: accepted.filter((reason) => !used.has(reason)).map(({ line }) => line) }
}

/** What would make every answer different, or stop half of them, is said before the first question. */
async function checkSettings(servers: readonly [URL, URL]): Promise<void> {
  const addresses = await Promise.all(servers.map(async (server) => {
    const { body, failed } = await askUsual(server, usual('/v2/cards?q=tcgplayer.url:http*%20OR%20cardmarket.url:http*&pageSize=1&select=tcgplayer.url,cardmarket.url'))
    if (failed !== undefined) throw new Error(`${server.origin}: ${failed}`)
    const limited = (await fetch(new URL('/v2/types', server))).headers.has('ratelimit-limit')
    if (limited) throw new Error(`${server.origin} limits its visitors. Start it with RATE_LIMIT=0 MAX_VISITOR_MS=0`)
    return /"url":"(.+?)\/prices\//.exec(body.toString())?.[1]
  }))
  // When only one has links, that is for the comparison to show.
  if (addresses[0] && addresses[1] && addresses[0] !== addresses[1]) throw new Error(`The links to the shops differ on every card: ${addresses.join(' and ')}. Start both servers with the same PUBLIC_URL`)
}

const show = ({ question, part, one, other }: Difference) => `${question}\n    ${part}\n      1: ${one}\n      2: ${other}`

if (import.meta.main) {
  const [first, second, ...words] = process.argv.slice(2), wanted = words.join(' ')
  if (!first || !second) throw new Error('Usage: npm run compare -- <address> <address>. The beginning of scripts/compare.ts says how to start the two servers')
  const servers = [new URL(first), new URL(second)] as const
  if (servers.some(({ protocol }) => protocol !== 'http:')) throw new Error('Both addresses have to begin with http://. So many questions are only for servers of your own, on this computer')
  await checkSettings(servers)
  const started = performance.now(), seconds = () => Math.round((performance.now() - started) / 1000)
  const all = await allQuestions(async (path) => {
    const answer = await fetch(new URL(path, servers[0]))
    if (!answer.ok) throw new Error(`${answer.status} from ${path}, which is needed to know what to ask`)
    return answer.json()
  })
  const questions = all.filter(({ name }) => name.includes(wanted))
  if (!questions.length) throw new Error(`No question has "${wanted}" in it`)
  console.log(`${questions.length} questions (ready after ${seconds()} s)`)
  const { differences, unused } = await compare(servers, questions, readAccepted(await readFile(new URL('compare-accepted.txt', import.meta.url), 'utf8')))
  agent.destroy()
  await writeFile(new URL('../compare.log', import.meta.url), differences.map(show).join('\n') + '\n')
  const SHOWN = 20
  for (const difference of differences.slice(0, SHOWN)) console.log(show(difference))
  if (differences.length > SHOWN) console.log(`... and ${differences.length - SHOWN} more, all of them in compare.log`)
  // Only the whole list of questions can say that a reason is not needed.
  const needless = wanted ? [] : unused
  for (const line of needless) console.log(`This accepted difference never appeared, so take it out of scripts/compare-accepted.txt: ${line}`)
  const answers = new Set(differences.map(({ question }) => question)).size
  console.log(differences.length ? `${differences.length} differences in the answers to ${answers} of ${questions.length} questions (${seconds()} s).` : `No difference in ${questions.length} questions (${seconds()} s).`)
  if (differences.length || needless.length) process.exitCode = 1
}
