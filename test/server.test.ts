/** End to end: starts the real server on a free port with its own data folder and talks to it over HTTP. */
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { connect } from 'node:net'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { networkInterfaces, tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { fileURLToPath } from 'node:url'
import { acceptsGzip } from '../src/http.ts'
import { addressOf, createLimiter } from '../src/limit.ts'
import { nextLook } from '../src/collect.ts'
import { acceptPrices } from '../src/prices.ts'
import { addressSetting, choiceSetting, numberSetting, secretSetting } from '../src/settings.ts'

const root = fileURLToPath(new URL('..', import.meta.url))
const fake = new URL('fixtures/fake-shops.mjs', import.meta.url).href
const today = new Date().toISOString().slice(0, 10).replaceAll('-', '/')
const links = JSON.parse(await readFile(join(root, 'mapping/links.json'), 'utf8')) as Record<string, { tp?: number; cm?: number }>
const CARD = 'sv3-125'
const cardmarket = JSON.stringify([{ idProduct: links[CARD]!.cm, avg: 7, low: 1, trend: 5 }])
const old = { low: 9, mid: 9, high: 9, market: 9, directLow: null }
const saved = JSON.stringify({
  tcgplayer: { updatedAt: '2026/12/01', products: { [links[CARD]!.tp!]: { holofoil: old } } },
  cardmarket: { updatedAt: '2026/12/01', products: { [links[CARD]!.cm!]: { idProduct: links[CARD]!.cm, avg: 9, trend: 9 } } },
})

async function start(t: TestContext, env: Record<string, string>, savedPrices?: string, savedHistory?: string) {
  const dir = await mkdtemp(join(tmpdir(), 'openptcg-'))
  if (savedPrices !== undefined) await writeFile(join(dir, 'prices.json'), savedPrices)
  if (savedHistory !== undefined) await writeFile(join(dir, 'history.db'), savedHistory)
  const child = spawn(process.execPath, ['--import', fake, 'src/server.ts'], { cwd: root, env: { ...process.env, PORT: '0', PUBLIC_URL: 'https://cards.example', PRICES_DIR: dir, FAKE_CARDMARKET: cardmarket, ...env } })
  let log = ''
  child.stdout.on('data', (chunk) => { log += chunk })
  child.stderr.on('data', (chunk) => { log += chunk })
  const exited = new Promise<number | null>((resolve) => child.on('exit', resolve))
  t.after(async () => { child.kill('SIGKILL'); await exited; await rm(dir, { recursive: true, force: true }) })
  const until = async (pattern: RegExp) => {
    for (let i = 0; i < 300; i++) {
      const found = pattern.exec(log)
      if (found) return found
      if (child.exitCode !== null) break
      await new Promise((resolve) => setTimeout(resolve, 50))
    }
    throw new Error(`No ${pattern} in the server log:\n${log}`)
  }
  const port = (await until(/on port (\d+)/))[1]
  const get = (path: string, init?: RequestInit) => fetch(`http://localhost:${port}${path}`, { redirect: 'manual', ...init })
  return { child, exited, log: () => log, port: Number(port), until, get, dir, card: async () => ((await (await get(`/v2/cards/${CARD}`)).json()) as any).data }
}

test('a fresh start loads prices, saves them and reports them as current', async (t) => {
  const server = await start(t, { FAKE_SHOPS: 'good' })
  await server.until(/Prices updated/)
  const card = await server.card()
  assert.deepEqual(card.tcgplayer, { url: `https://cards.example/prices/tcgplayer/${CARD}`, updatedAt: today, prices: { holofoil: { low: 1, mid: 2, high: 3, market: 2.5, directLow: null } } })
  assert.equal(card.cardmarket.prices.averageSellPrice, 7)
  const health = await (await server.get('/health')).json() as any
  assert.deepEqual(health.prices, { tcgplayer: { updatedAt: today, stale: false }, cardmarket: { updatedAt: today, stale: false } })
  assert.equal((await server.get(`/prices/tcgplayer/${CARD}`)).status, 302)
  assert.ok(JSON.parse(await readFile(join(server.dir, 'prices.json'), 'utf8')).tcgplayer)
})

for (const mode of ['empty', 'down', 'renamed']) {
  test(`the last good prices stay when the shops' download is ${mode}`, async (t) => {
    const server = await start(t, { FAKE_SHOPS: mode }, saved)
    await server.until(/TCGplayer price refresh failed/)
    await server.until(/Cardmarket price refresh failed/)
    const card = await server.card()
    assert.deepEqual(card.tcgplayer.prices.holofoil, old)
    assert.equal(card.cardmarket.prices.averageSellPrice, 9)
    assert.equal(((await (await server.get('/health')).json()) as any).prices.tcgplayer.stale, true)
    assert.equal(await readFile(join(server.dir, 'prices.json'), 'utf8'), saved)
  })
}

test('a restart does not download again what is already saved', async (t) => {
  const prices = JSON.parse(saved)
  prices.tcgplayer.updatedAt = today
  const server = await start(t, { FAKE_SHOPS: 'good' }, JSON.stringify(prices))
  await server.until(/Prices updated/)
  const card = await server.card()
  assert.deepEqual(card.tcgplayer.prices.holofoil, old)
  assert.equal(card.cardmarket.prices.averageSellPrice, 7)
})

test('prices are looked for every 6 hours, and an hour after a problem', () => {
  const hour = 60 * 60 * 1000
  assert.deepEqual([nextLook(true), nextLook(false)], [6 * hour, hour])
})

test('the server keeps looking for prices, and downloads nothing from TCGplayer while its date is the same', async (t) => {
  const server = await start(t, { FAKE_SHOPS: 'good', FAKE_HOURS: 'on' })
  await server.until(/(Waited 6 h[^]*){3}/)
  const asked = (name: string) => server.log().split(`Asked for ${name}\n`).length - 1
  assert.ok(asked('last-updated.txt') >= 3)
  assert.deepEqual([asked('groups'), asked('prices')], [1, 1])
  const down = await start(t, { FAKE_SHOPS: 'down', FAKE_HOURS: 'on' })
  await down.until(/(Waited 1 h[^]*){2}/)
})

test('one shop changing its format does not stop the other', async (t) => {
  const server = await start(t, { FAKE_SHOPS: 'changed' }, saved)
  await server.until(/Prices updated/)
  const card = await server.card()
  assert.equal(card.tcgplayer.prices.holofoil.market, 2.5)
  assert.equal(card.cardmarket.prices.averageSellPrice, 9)
})

for (const damaged of ['{"tcgplayer":{"upd', 'null', '{"tcgplayer":{}}', '{"cardmarket":{"updatedAt":5,"products":[]}}']) {
  test(`a damaged price file does not stop the server from starting: ${damaged}`, async (t) => {
    const server = await start(t, { FAKE_SHOPS: 'good' }, damaged)
    await server.until(/Prices updated/)
    assert.equal((await server.card()).tcgplayer.prices.holofoil.market, 2.5)
  })
}

test('a damaged history does not stop the server, and the file stays as it is', async (t) => {
  const damaged = 'not a history '.repeat(500)
  const server = await start(t, { FAKE_SHOPS: 'good', HISTORY: 'on' }, undefined, damaged)
  await server.until(/Price history is off.*history\.db/)
  await server.until(/Prices updated/)
  assert.equal((await server.card()).tcgplayer.prices.holofoil.market, 2.5)
  assert.equal(((await (await server.get('/health')).json()) as any).history, false)
  assert.equal(await readFile(join(server.dir, 'history.db'), 'utf8'), damaged)
})

test('nonsense values and dates from a shop are not passed on', async (t) => {
  const server = await start(t, { FAKE_SHOPS: 'nonsense' }, saved)
  await server.until(/Cardmarket price refresh failed/)
  await server.until(/Prices updated/)
  const card = await server.card()
  assert.equal(card.tcgplayer.prices.holofoil.low, null)
  assert.equal(card.cardmarket.updatedAt, '2026/12/01')
})

test('a first download without any price is not saved', async (t) => {
  const server = await start(t, { FAKE_SHOPS: 'renamed' })
  await server.until(/TCGplayer price refresh failed/)
  await server.until(/Cardmarket price refresh failed/)
  const card = await server.card()
  assert.deepEqual([card.tcgplayer, card.cardmarket], [undefined, undefined])
})

test('a download missing part of the shop does not replace the old prices', () => {
  const list = (priced: number, unpriced = 0) => ({ updatedAt: today, products: Object.fromEntries(Array.from({ length: priced + unpriced }, (_, i) => [i, { price: i < priced ? 1 : null }])) })
  const wanted = (n: number) => new Set(Array.from({ length: n }, (_, i) => i))
  const accept = (fresh: ReturnType<typeof list>, before: ReturnType<typeof list>, n = 100) => acceptPrices(fresh, before, wanted(n), (product) => product.price !== null)
  assert.throws(() => accept(list(50), list(100)), /Only 50 products with a price, 100 before/)
  assert.throws(() => accept(list(50, 50), list(100)), /Only 50 products with a price, 100 before/)
  assert.ok(accept(list(95), list(100)))
  assert.ok(accept(list(60, 40), list(60, 40)), 'a product without a price is normal')
  assert.ok(accept(list(50), list(100), 50), 'products we no longer link to do not count')
})

test('a mistyped limit stops the server from starting', () => {
  for (const text of ['60/min', '1s', '-1', 'NaN']) assert.throws(() => numberSetting('RATE_LIMIT', 0, { RATE_LIMIT: text }), /RATE_LIMIT must be a whole number/)
  assert.equal(numberSetting('RATE_LIMIT', 7, { RATE_LIMIT: '' }), 7)
  assert.equal(numberSetting('RATE_LIMIT', 7, { RATE_LIMIT: '60' }), 60)
})

test('a mistyped choice or address stops the server from starting', () => {
  const prices = (text?: string) => choiceSetting('PRICES', ['on', 'off'], 'on', { PRICES: text })
  assert.deepEqual([undefined, '', 'off', 'Off', ' OFF '].map(prices), ['on', 'on', 'off', 'off', 'off'])
  assert.throws(() => prices('no'), /PRICES must be "on" or "off", not "no"/)
  const address = (text?: string) => addressSetting('PUBLIC_URL', 'http://localhost:3000', { PUBLIC_URL: text })
  assert.deepEqual([undefined, '', 'https://cards.example/', 'http://10.0.0.5:3000/cards'].map(address), ['http://localhost:3000', 'http://localhost:3000', 'https://cards.example', 'http://10.0.0.5:3000/cards'])
  for (const text of ['cards.example', 'cards.example:3000', 'localhost:3000', 'ftp://cards.example', 'https://']) assert.throws(() => address(text), /PUBLIC_URL must be a full web address, such as https:\/\/api.example.com, not/, text)
})

test('Japanese cards are served unless they are turned off', async (t) => {
  const [on, off] = await Promise.all([start(t, { PRICES: 'off' }), start(t, { PRICES: 'off', JAPANESE: 'off' })])
  const health = async (server: typeof on) => (await (await server.get('/health')).json() as any).japanese
  assert.equal((await on.get('/ja/v2/cards/SV3_ja-66')).status, 200)
  assert.ok((await health(on)).cards > 11_000)
  assert.equal((await off.get('/ja/v2/cards/SV3_ja-66')).status, 404)
  assert.equal(await health(off), null)
})

test('0 turns each limit off', async (t) => {
  const server = await start(t, { PRICES: 'Off', RATE_LIMIT: '9', MAX_VISITOR_MS: '0', MAX_SEARCH_MS: '0' })
  for (let i = 0; i < 2; i++) assert.equal((await server.get('/v2/cards?q=name:charizard')).status, 200)
})

test('one visitor sending slow searches is cut off before others have to wait long', async (t) => {
  const server = await start(t, { PRICES: 'off', RATE_LIMIT: '60', CLIENT_IP_HEADER: 'X-Forwarded-For', MAX_SEARCH_MS: '300', MAX_VISITOR_MS: '600' })
  const slow = `/v2/cards?q=${Array.from({ length: 150 }, () => `attacks.text:*${'?'.repeat(60)}~`).join('+OR+')}`
  const attack = Promise.all(Array.from({ length: 40 }, async () => (await server.get(slow, { headers: { 'X-Forwarded-For': '203.0.113.1' } })).status))
  await new Promise((resolve) => setTimeout(resolve, 50))
  const started = performance.now()
  assert.equal((await server.get('/v2/cards/base1-4', { headers: { 'X-Forwarded-For': '203.0.113.2' } })).status, 200)
  assert.ok(performance.now() - started < 2500, `waited ${Math.round(performance.now() - started)} ms`)
  const statuses = await attack
  assert.ok(statuses.filter((status) => status === 400).length <= 4, String(statuses))
  assert.ok(statuses.includes(429))
})

test('many requests at once on one connection are answered in turn, or the connection is closed', async (t) => {
  const server = await start(t, { PRICES: 'off' })
  const send = (count: number) => new Promise<string>((resolve) => {
    let text = ''
    const socket = connect(server.port, '127.0.0.1', () => socket.write('GET /v2/types HTTP/1.1\r\nHost: a\r\n\r\n'.repeat(count - 1) + 'GET /v2/types HTTP/1.1\r\nHost: a\r\nConnection: close\r\n\r\n'))
    socket.on('data', (chunk) => { text += chunk }).on('error', () => {}).on('close', () => resolve(text))
  })
  assert.equal((await send(5)).split('HTTP/1.1 200').length - 1, 5)
  assert.ok((await send(600)).split('HTTP/1.1 200').length - 1 < 30)
  assert.equal((await server.get('/v2/types')).status, 200)
})

test('answers that nobody reads are dropped, and a slow reader still gets all of them', { timeout: 20_000 }, async (t) => {
  const server = await start(t, { PRICES: 'off', MAX_STALL_MS: '2000' })
  // So much that the system's own buffers cannot hold it, which one answer would fit in.
  const count = 20, path = '/v1/cards?pageSize=1000&page=8'
  const ask = () => {
    const socket = connect(server.port, '127.0.0.1', () => socket.write(`GET ${path} HTTP/1.1\r\nHost: a\r\n\r\n`.repeat(count - 1) + `GET ${path} HTTP/1.1\r\nHost: a\r\nConnection: close\r\n\r\n`))
    const visitor = { socket, size: 0, closed: new Promise((resolve) => socket.on('close', resolve)) }
    socket.on('error', () => {})
    return visitor
  }
  const whole = count * Number((await server.get(path, { method: 'HEAD', headers: { 'Accept-Encoding': 'identity' } })).headers.get('content-length'))
  const unread = ask(), slow = ask(), started = performance.now()
  // Small bites, like a slow line. Reading whatever is there would take most of it at once and then stand still.
  const reading = setInterval(() => {
    while (slow.size < whole * (performance.now() - started) / 4000) {
      const bite: Buffer | null = slow.socket.read()
      if (!bite) break
      slow.size += bite.length
    }
  }, 10)
  await slow.closed
  clearInterval(reading)
  assert.ok(slow.size > whole, `${slow.size} of ${whole}`)
  assert.ok(performance.now() - started > 3000, 'this took longer than a visitor may stand still')
  // Node needs up to two intervals to be sure that nothing moves.
  await new Promise((resolve) => setTimeout(resolve, 6000 - (performance.now() - started)))
  unread.socket.on('data', (chunk) => { unread.size += chunk.length })
  await unread.closed
  assert.ok(unread.size < whole, `${unread.size} of ${whole}`)
})

test('answers that are still on their way count until they are taken', async (t) => {
  // Minutes pass fifty times as fast, and one answer never finishes.
  const slip = "import('node:http').then(({ServerResponse:{prototype:p}})=>{const{end}=p;p.end=function(...a){return/unread/.test(this.req.url)?this:end.apply(this,a)}});const now=Date.now;Date.now=()=>now()*50"
  const server = await start(t, { PRICES: 'off', RATE_LIMIT: '1', CLIENT_IP_HEADER: 'X-Forwarded-For', NODE_OPTIONS: `--import=data:text/javascript,${encodeURIComponent(slip)}` })
  const from = async (ip: string) => (await server.get('/v2/types', { headers: { 'X-Forwarded-For': ip } })).status
  const pause = () => new Promise((resolve) => setTimeout(resolve, 1300))
  const socket = connect(server.port, '127.0.0.1', () => socket.write('GET /v2/types?unread HTTP/1.1\r\nHost: a\r\nX-Forwarded-For: 203.0.113.1\r\n\r\n'))
  await pause()
  assert.deepEqual([await from('203.0.113.1'), await from('203.0.113.2')], [429, 200])
  socket.destroy()
  await pause()
  assert.equal(await from('203.0.113.1'), 200)
})

test('one visitor cannot collect unread answers from minute to minute', () => {
  let time = 0
  const limiter = createLimiter(2, 0, () => time)
  const ask = (ip: string) => { const wait = limiter.wait(ip); if (wait === 0) limiter.hold(ip); return wait }
  assert.deepEqual([ask('203.0.113.1'), ask('203.0.113.1')], [0, 0])
  time = 60_000
  assert.equal(ask('203.0.113.1'), 60)
  assert.equal(ask('203.0.113.2'), 0, 'others are still served')
  limiter.release('203.0.113.1')
  assert.equal(ask('203.0.113.1'), 0)
  assert.equal(ask('2001:db8:1:2::1'), 0)
  const many = createLimiter(1000, 0, () => time)
  for (let i = 0; i < 100; i++) { assert.equal(many.wait('203.0.113.1'), 0); many.hold('203.0.113.1') }
  assert.ok(many.wait('203.0.113.1') > 0)
})

test('one heavy search cannot hold up other visitors', async (t) => {
  const server = await start(t, { PRICES: 'off' })
  const many = (term: string) => encodeURIComponent(Array.from({ length: 300 }, () => term).join(' OR '))
  for (const path of [`/v2/cards?q=${many('attacks.text:*the*damage*z')}`, `/v1/cards?attackText=${Array.from({ length: 1800 }, (_, i) => `zq${i}`).join('|')}`, `/v2/cards?orderBy=${Array(800).fill('attacks.text')}`]) {
    const heavy = server.get(path)
    await new Promise((resolve) => setTimeout(resolve, 20))
    const started = performance.now()
    assert.equal((await server.get('/v2/cards/base1-4')).status, 200)
    assert.ok(performance.now() - started < 2500, `waited ${Math.round(performance.now() - started)} ms behind ${path.slice(0, 30)}`)
    assert.equal((await heavy).status, 400, path.slice(0, 30))
  }
  const ids = Array.from({ length: 102 }, (_, i) => `base1-${i + 1}`)
  const lookup = await (await server.get(`/v2/cards?q=${encodeURIComponent(ids.map((id) => `id:${id}`).join(' OR '))}`)).json() as any
  assert.equal(lookup.totalCount, 102)
})

test('the request limit is per visitor and never blocks health checks', async (t) => {
  const server = await start(t, { PRICES: 'off', RATE_LIMIT: '3', CLIENT_IP_HEADER: 'X-Forwarded-For' })
  const from = (ip: string, path = '/v2/types') => server.get(path, { headers: { 'X-Forwarded-For': ip } })
  for (let i = 0; i < 3; i++) assert.equal((await from('203.0.113.1')).status, 200)
  const refused = await from('203.0.113.1')
  assert.equal(refused.status, 429)
  assert.ok(Number(refused.headers.get('retry-after')) > 0)
  assert.equal(refused.headers.get('access-control-allow-origin'), '*')
  assert.equal((await from('198.51.100.7, 203.0.113.1')).status, 429, 'an address the visitor made up is ignored')
  assert.equal((await from('203.0.113.2')).status, 200)
  assert.equal((await from('203.0.113.1', '/health')).status, 200)
  for (const path of ['/v2/types?x=/health', '/v2/cards/health', '/v2/cards/x/health']) assert.equal((await from('203.0.113.1', path)).status, 429, path)
})

const LIMIT_HEADERS = ['ratelimit-limit', 'ratelimit-remaining', 'ratelimit-reset', 'access-control-expose-headers']

test('every limited answer says how many requests are left', async (t) => {
  const server = await start(t, { PRICES: 'off', RATE_LIMIT: '4', MAX_VISITOR_MS: '0' })
  const names = 'RateLimit-Limit, RateLimit-Remaining, RateLimit-Reset'
  const check = (response: Response, status: number, remaining: string, exposed = status === 429 ? `Retry-After, ${names}` : names) => {
    assert.equal(response.status, status)
    assert.deepEqual(['ratelimit-limit', 'ratelimit-remaining', 'access-control-expose-headers'].map((name) => response.headers.get(name)), ['4', remaining, exposed])
    const reset = Number(response.headers.get('ratelimit-reset'))
    assert.ok(reset > 0 && reset <= 60, `reset is ${reset}`)
  }
  const first = await server.get('/v2/types')
  check(first, 200, '3')
  check(await server.get('/v2/types', { headers: { 'If-None-Match': first.headers.get('etag')! } }), 304, '2')
  check(await server.get('/v1/cards?pageSize=1'), 200, '1', `Page-Size, Count, Total-Count, ${names}`)
  check(await server.get('/v2/cards/none'), 404, '0')
  for (let i = 0; i < 2; i++) check(await server.get('/v2/types'), 429, '0')
  const health = await server.get('/health')
  assert.equal(health.status, 200)
  assert.deepEqual(LIMIT_HEADERS.map((name) => health.headers.get(name)), [null, null, null, null])
})

test('a network that keeps copies gets nothing that belongs to one visitor, and keeps only good answers', async (t) => {
  const key = 'k'.repeat(32)
  const server = await start(t, { PRICES: 'off', RATE_LIMIT: '4', MAX_VISITOR_MS: '0', SKIP_LIMIT_KEY: key })
  const ask = async (path: string, more: Record<string, string> = {}) => {
    const answer = await server.get(path, { headers: { 'CDN-Loop': 'cloudflare', ...more } })
    return { status: answer.status, keep: answer.headers.get('cache-control'), left: answer.headers.get('ratelimit-remaining'), etag: answer.headers.get('etag')!, exposed: answer.headers.get('access-control-expose-headers'), vary: answer.headers.get('vary') }
  }
  const good = await ask('/v2/types')
  assert.deepEqual([good.status, good.keep, good.left, good.exposed, good.vary], [200, 'public, max-age=300', null, null, 'Accept-Encoding'])
  // What the network learns here is added to its copy.
  const unchanged = await ask('/v2/types', { 'If-None-Match': good.etag })
  assert.deepEqual([unchanged.status, unchanged.keep, unchanged.left], [304, 'public, max-age=300', null])
  // These go to one visitor only, so they may say how much that visitor has left.
  const missing = await ask('/v2/cards/none'), bad = await ask('/v2/cards?q=(')
  assert.deepEqual([missing.status, missing.keep, missing.left, bad.status, bad.keep, bad.left], [404, 'no-store', '1', 400, 'no-store', '0'])
  const refused = await ask('/v2/types')
  assert.deepEqual([refused.status, refused.keep, refused.left], [429, 'no-store', '0'])
  assert.equal((await ask('/health')).keep, 'no-store')
  assert.equal((await server.get('/health')).headers.get('x-content-type-options'), 'nosniff', 'browsers must not guess that an answer is a page')
  const ours = await ask('/v2/types', { 'X-Skip-Limit-Key': key })
  assert.deepEqual([ours.status, ours.keep], [200, 'no-store'])
  assert.equal((await server.get('/v2/types', { method: 'POST' })).headers.get('cache-control'), 'no-store')
})

test("a browser's question before the real request costs nothing and is always answered", async (t) => {
  const server = await start(t, { PRICES: 'off', RATE_LIMIT: '1' })
  const ask = () => server.get('/v2/types', { method: 'OPTIONS', headers: { Origin: 'https://app.example', 'Access-Control-Request-Method': 'GET', 'Access-Control-Request-Headers': 'x-api-key' } })
  const send = () => server.get('/v2/types', { headers: { Origin: 'https://app.example', 'X-Api-Key': 'x' } })
  assert.deepEqual([(await ask()).status, (await send()).status], [204, 200])
  const again = await ask(), refused = await send()
  assert.deepEqual([again.status, again.headers.get('access-control-allow-headers'), refused.status], [204, 'x-api-key', 429])
  assert.ok(Number(refused.headers.get('retry-after')) > 0)
  assert.match(refused.headers.get('access-control-expose-headers')!, /\bRetry-After\b/)
})

test('only the right key skips the limit', async (t) => {
  const key = 'k'.repeat(32)
  const server = await start(t, { PRICES: 'off', RATE_LIMIT: '1', SKIP_LIMIT_KEY: key })
  const send = (value: string) => server.get('/v2/types', { headers: { 'X-Skip-Limit-Key': value } })
  for (let i = 0; i < 3; i++) {
    const answer = await send(key)
    assert.equal(answer.status, 200)
    assert.equal(answer.headers.get('ratelimit-limit'), null)
  }
  assert.equal((await send('wrong')).headers.get('ratelimit-remaining'), '0')
  for (const wrong of ['wrong', '', key + 'k']) assert.equal((await send(wrong)).status, 429)
  const without = await start(t, { PRICES: 'off', RATE_LIMIT: '1', SKIP_LIMIT_KEY: '' })
  assert.deepEqual([(await without.get('/v2/types', { headers: { 'X-Skip-Limit-Key': '' } })).status, (await without.get('/v2/types', { headers: { 'X-Skip-Limit-Key': '' } })).status], [200, 429])
  assert.throws(() => secretSetting('SKIP_LIMIT_KEY', { SKIP_LIMIT_KEY: 'short' }), /at least 32 characters$/)
})

test('numbers about use are on a port of their own, without our own tests', async (t) => {
  const key = 'k'.repeat(32)
  const server = await start(t, { FAKE_SHOPS: 'good', METRICS_PORT: '0', SKIP_LIMIT_KEY: key, CLIENT_IP_HEADER: 'X-Forwarded-For' })
  const port = (await server.until(/Metrics on port (\d+)/))[1]
  await server.until(/Prices updated/)
  await server.get('/v2/cards/base1-4')
  await server.get('/v2/cards/base1-4', { headers: { 'X-Skip-Limit-Key': key } })
  await server.get('/v2/cards/none')
  await server.get('/v2/cards/%')
  for (let i = 0; i < 3; i++) assert.equal(((await (await server.get('/v2/cards?q=name:pikablu', { headers: { 'X-Forwarded-For': `203.0.113.${i}` } })).json()) as any).totalCount, 0)
  const text = await (await fetch(`http://localhost:${port}/metrics`)).text()
  for (const line of ['route="card",status="200"} 1', 'route="card",status="404"} 1', 'route="card",status="400"} 1', 'route="card search",status="200"} 3', 'shop="tcgplayer",result="ok"} 1', 'openptcg_prices{shop="tcgplayer"} 1']) assert.ok(text.includes(line), `${line}\n${text}`)
  assert.deepEqual(((await (await fetch(`http://localhost:${port}/usage`)).json()) as any).nothingFound, { 'name:pikablu': 3 })
  assert.equal((await server.get('/metrics')).status, 404)
  assert.equal((await server.get('/usage')).status, 404)
})

test('the numbers about use can only be read on the same computer, unless METRICS_HOST says otherwise', async (t) => {
  const outside = Object.values(networkInterfaces()).flat().find((address) => address?.family === 'IPv4' && !address.internal)?.address
  if (!outside) { t.skip('needs a network'); return }
  const reach = async (env: Record<string, string>) => {
    const server = await start(t, { PRICES: 'off', METRICS_PORT: '0', ...env })
    const port = (await server.until(/Metrics on port (\d+)/))[1]
    assert.equal((await fetch(`http://127.0.0.1:${port}/metrics`)).status, 200)
    return fetch(`http://${outside}:${port}/metrics`, { signal: AbortSignal.timeout(3000) }).then(({ status }) => status, () => 'closed')
  }
  assert.deepEqual(await Promise.all([reach({}), reach({ METRICS_HOST: '0.0.0.0' })]), ['closed', 200])
})

test('without a request limit no answer mentions one', async (t) => {
  const server = await start(t, { PRICES: 'off', RATE_LIMIT: '0' })
  const response = await server.get('/v2/types')
  assert.deepEqual(LIMIT_HEADERS.map((name) => response.headers.get(name)), [null, null, null, null])
})

test('no requests are left once the time is used up, and all are back after the minute', () => {
  let time = 0
  const limiter = createLimiter(5, 1000, () => time)
  const left = () => { const headers = limiter.headers('203.0.113.1'); return [headers['ratelimit-remaining'], headers['ratelimit-reset']] }
  limiter.wait('203.0.113.1')
  assert.deepEqual(left(), ['4', '60'])
  time = 20_500
  limiter.spend('203.0.113.1', 1000)
  assert.deepEqual(left(), ['0', '40'])
  time = 60_000
  assert.deepEqual(left(), ['5', '0'])
})

test('the request limit resets each minute and groups an IPv6 network', () => {
  let time = 0
  const { wait: limit } = createLimiter(1, 1000, () => time)
  assert.equal(limit('2001:db8:1:2::1'), 0)
  assert.equal(limit('2001:db8:1:2:aaaa::9'), 60)
  assert.equal(limit('2001:db8:1:3::1'), 0)
  time = 60_000
  assert.equal(limit('2001:db8:1:2::1'), 0)
})

test('a port that a proxy adds does not make a new visitor', async (t) => {
  for (const [sent, address] of [['203.0.113.1:1000', '203.0.113.1'], ['203.0.113.1', '203.0.113.1'], ['[2001:db8::1]:443', '2001:db8::1'], ['[2001:db8::1]', '2001:db8::1'], ['2001:db8::1:443', '2001:db8::1:443'], ['::ffff:203.0.113.1', '::ffff:203.0.113.1']]) assert.equal(addressOf(sent!), address)
  const server = await start(t, { PRICES: 'off', RATE_LIMIT: '1', CLIENT_IP_HEADER: 'X-Forwarded-For' })
  const from = async (ip: string) => (await server.get('/v2/types', { headers: { 'X-Forwarded-For': ip } })).status
  assert.deepEqual([await from('203.0.113.1:1000'), await from('203.0.113.1:1001'), await from('203.0.113.1')], [200, 429, 429])
})

/** Sends a request that fetch would refuse to make. */
const raw = (port: number, line: string) => new Promise<string>((resolve) => {
  let text = ''
  const socket = connect(port, '127.0.0.1', () => socket.write(`${line} HTTP/1.1\r\nHost: a\r\nConnection: close\r\n\r\n`))
  socket.on('data', (chunk) => { text += chunk }).on('close', () => resolve(text))
})

test('an address that cannot be read is a 400 like any other', async (t) => {
  const server = await start(t, { PRICES: 'off' })
  const answer = await raw(server.port, 'GET //')
  assert.match(answer, /^HTTP\/1\.1 400 /)
  assert.match(answer, /access-control-allow-origin: \*/i)
  assert.match(answer, /"code":400/)
  assert.match(await raw(server.port, 'TRACE /v2/types'), /^HTTP\/1\.1 400 /)
})

test('a search that is too long gets an answer a web page can read', async (t) => {
  const server = await start(t, { PRICES: 'off' })
  const search = (count: number) => `/v2/cards?pageSize=1&q=${encodeURIComponent(Array.from({ length: count }, () => 'id:swsh12pt5gg-GG01').join(' OR '))}`
  assert.equal((await server.get(search(500))).status, 200, 'as many as docs/search.md promises')
  for (const count of [700, 5000, 50_000]) {
    const refused = await server.get(search(count))
    assert.equal(refused.status, 431, String(count))
    assert.equal(refused.headers.get('access-control-allow-origin'), '*')
    assert.match(refused.headers.get('content-type')!, /application\/json/)
    const { error } = await refused.json() as any
    assert.equal(error.code, 431)
    assert.match(error.message, /too long/)
  }
  const both = await raw(server.port, `GET /v2/types HTTP/1.1\r\nHost: a\r\n\r\nGET /${'x'.repeat(20_000)}`)
  assert.match(both, /^HTTP\/1\.1 200 .*HTTP\/1\.1 431 /s, 'the answer before it is still sent, and sent first')
  assert.match(await raw(server.port, 'nonsense'), /^HTTP\/1\.1 400 .*access-control-allow-origin: \*.*"code":400/is)
  assert.equal((await server.get('/v2/types')).status, 200)
})

test('a mistake in our own code is a 500 and is logged', async (t) => {
  const slip = 'Response.prototype.arrayBuffer=()=>{throw(new(TypeError)("our_slip"))}'
  const server = await start(t, { PRICES: 'off', NODE_OPTIONS: `--import=data:text/javascript,${encodeURIComponent(slip)}` })
  const response = await server.get('/v2/types')
  assert.equal(response.status, 500)
  assert.equal(response.headers.get('access-control-allow-origin'), '*')
  assert.match(await response.text(), /"code":500/)
  await server.until(/TypeError: our_slip/)
})

test('answers are compressed, and HEAD has no body', async (t) => {
  const server = await start(t, { PRICES: 'off' })
  const sets = await server.get('/v2/sets', { headers: { 'Accept-Encoding': 'gzip' } })
  assert.equal(sets.headers.get('content-encoding'), 'gzip')
  const head = await server.get('/v2/cards/base1-4', { method: 'HEAD' })
  assert.equal(head.status, 200)
  assert.equal(await head.text(), '')
})

test('an answer the app already has is not sent again', async (t) => {
  const server = await start(t, { FAKE_SHOPS: 'good' }, saved)
  const path = `/v2/cards/${CARD}`
  const before = await server.get(path)
  await server.until(/Prices updated/)
  const first = await server.get(path)
  const etag = first.headers.get('etag')!
  assert.ok(etag)
  if (((await before.json()) as any).data.tcgplayer.updatedAt !== today) assert.notEqual(before.headers.get('etag'), etag, 'new prices change the tag')
  for (const tag of [etag, etag.replace('W/', ''), `"other", ${etag}`, '*']) {
    const again = await server.get(path, { headers: { 'If-None-Match': tag, 'Accept-Encoding': 'gzip' } })
    assert.equal(again.status, 304, tag)
    assert.equal(await again.text(), '')
    assert.deepEqual(['etag', 'cache-control', 'access-control-allow-origin'].map((name) => again.headers.get(name)), [etag, 'public, max-age=300', '*'])
  }
  assert.equal((await server.get(path, { headers: { 'If-None-Match': '"other"' } })).status, 200)
  assert.equal((await server.get('/v2/cards/none', { headers: { 'If-None-Match': '*' } })).status, 404)
  assert.equal((await server.get('/health')).headers.get('etag'), null)
})

test('gzip is only used when the client accepts it', () => {
  for (const header of ['gzip', 'gzip, deflate, br', 'deflate, GZIP;q=0.5', 'gzip; q=1.0', 'gzip;q=0.01']) assert.ok(acceptsGzip(header), header)
  const started = performance.now()
  acceptsGzip(`gzip${' '.repeat(15_000)}x`)
  assert.ok(performance.now() - started < 50, 'a long header must not hold up the server')
  for (const header of [undefined, '', 'br', 'gzip;q=0', 'deflate, gzip; q=0.000', 'notgzip']) assert.ok(!acceptsGzip(header), header)
})

test('a stop request finishes the answer in progress and exits cleanly', { skip: process.platform === 'win32' && 'Windows has no SIGTERM' }, async (t) => {
  const server = await start(t, { PRICES: 'off' })
  const inProgress = server.get('/v2/cards').then(async (response) => ((await response.json()) as any).count)
  await new Promise((resolve) => setTimeout(resolve, 5))
  server.child.kill('SIGTERM')
  assert.equal(await inProgress, 250)
  assert.equal(await server.exited, 0)
})

test('a finished answer is sent again, in the form each visitor takes, and never outlives the prices', async (t) => {
  const server = await start(t, { FAKE_SHOPS: 'good', FAKE_CLOSED: 'on', RATE_LIMIT: '20' }, saved)
  const path = '/v2/cards?q=set.id:sv3'
  const ask = async (encoding: string, headers: Record<string, string> = {}) => {
    const answer = await server.get(path, { headers: { 'Accept-Encoding': encoding, ...headers } })
    return { status: answer.status, zipped: answer.headers.get('content-encoding'), left: Number(answer.headers.get('ratelimit-remaining')), etag: answer.headers.get('etag')!, text: await answer.text() }
  }
  const updatedAt = ({ text }: { text: string }) => JSON.parse(text).data.find((card: { id: string }) => card.id === CARD).tcgplayer.updatedAt
  assert.equal(updatedAt(await ask('gzip')), '2026/12/01')
  await writeFile(join(server.dir, 'open'), '')
  await server.until(/Prices updated/)
  const first = await ask('gzip'), again = await ask('gzip'), plain = await ask('identity'), plainAgain = await ask('identity')
  assert.equal(updatedAt(first), today)
  assert.deepEqual([first, again, plain, plainAgain].map(({ zipped }) => zipped), ['gzip', 'gzip', null, null])
  assert.deepEqual([again.text, plain.text, plainAgain.text], [first.text, first.text, first.text])
  assert.deepEqual([first, again, plain, plainAgain].map(({ left }) => left), [18, 17, 16, 15], 'every answer counts for the limit')
  const unchanged = await ask('gzip', { 'If-None-Match': first.etag })
  assert.deepEqual([unchanged.status, unchanged.text, unchanged.zipped], [304, '', null])
  const head = await server.get(path, { method: 'HEAD', headers: { 'Accept-Encoding': 'identity' } })
  assert.equal(Number(head.headers.get('content-length')), Buffer.byteLength(first.text))
  assert.equal(await head.text(), '')
})
