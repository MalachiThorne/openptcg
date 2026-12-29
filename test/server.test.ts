/** End to end: starts the real server on a free port with its own data folder and talks to it over HTTP. */
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { copyFile, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { fileURLToPath } from 'node:url'
import { createLimiter } from '../src/limit.ts'

const root = fileURLToPath(new URL('..', import.meta.url))
const fake = new URL('fixtures/fake-shops.mjs', import.meta.url).href
const today = new Date().toISOString().slice(0, 10).replaceAll('-', '/')
const links = JSON.parse(await readFile(join(root, 'mapping/links.json'), 'utf8')) as Record<string, { tp?: number; cm?: number }>
const CARD = 'sv3-125'
const cardmarket = JSON.stringify([{ idProduct: links[CARD]!.cm, avg: 7, low: 1, trend: 5 }])
const old = { low: 9, mid: 9, high: 9, market: 9, directLow: null }
const saved = JSON.stringify({
  tcgplayer: { updatedAt: '2026/12/01', products: { [links[CARD]!.tp!]: { holofoil: old } } },
  cardmarket: { updatedAt: '2026/12/01', products: { [links[CARD]!.cm!]: { idProduct: links[CARD]!.cm, avg: 9 } } },
})

async function start(t: TestContext, env: Record<string, string>, savedPrices?: string) {
  const dir = await mkdtemp(join(tmpdir(), 'openptcg-'))
  await copyFile(join(root, 'data/base.json'), join(dir, 'base.json'))
  if (savedPrices !== undefined) await writeFile(join(dir, 'prices.json'), savedPrices)
  const child = spawn(process.execPath, ['--import', fake, 'src/server.ts'], { cwd: root, env: { ...process.env, PORT: '0', PUBLIC_URL: 'https://cards.example', DATA_DIR: dir, FAKE_CARDMARKET: cardmarket, ...env } })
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
  return { child, exited, until, get, dir, card: async () => ((await (await get(`/v2/cards/${CARD}`)).json()) as any).data }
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

for (const mode of ['empty', 'down']) {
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

test('one shop changing its format does not stop the other', async (t) => {
  const server = await start(t, { FAKE_SHOPS: 'changed' }, saved)
  await server.until(/Prices updated/)
  const card = await server.card()
  assert.equal(card.tcgplayer.prices.holofoil.market, 2.5)
  assert.equal(card.cardmarket.prices.averageSellPrice, 9)
})

test('a damaged price file does not stop the server from starting', async (t) => {
  const server = await start(t, { FAKE_SHOPS: 'good' }, '{"tcgplayer":{"upd')
  await server.until(/Prices updated/)
  assert.equal((await server.card()).tcgplayer.prices.holofoil.market, 2.5)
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

test('the request limit resets each minute and groups an IPv6 network', () => {
  let time = 0
  const limit = createLimiter(1, () => time)
  assert.equal(limit('2001:db8:1:2::1'), 0)
  assert.equal(limit('2001:db8:1:2:aaaa::9'), 60)
  assert.equal(limit('2001:db8:1:3::1'), 0)
  time = 60_000
  assert.equal(limit('2001:db8:1:2::1'), 0)
})

test('answers are compressed, and HEAD has no body', async (t) => {
  const server = await start(t, { PRICES: 'off' })
  const sets = await server.get('/v2/sets', { headers: { 'Accept-Encoding': 'gzip' } })
  assert.equal(sets.headers.get('content-encoding'), 'gzip')
  assert.equal(((await sets.json()) as any).totalCount, 177)
  const head = await server.get('/v2/cards/base1-4', { method: 'HEAD' })
  assert.equal(head.status, 200)
  assert.equal(await head.text(), '')
})

test('a stop request finishes the answer in progress and exits cleanly', { skip: process.platform === 'win32' && 'Windows has no SIGTERM' }, async (t) => {
  const server = await start(t, { PRICES: 'off' })
  const inProgress = server.get('/v2/cards').then(async (response) => ((await response.json()) as any).count)
  await new Promise((resolve) => setTimeout(resolve, 5))
  server.child.kill('SIGTERM')
  assert.equal(await inProgress, 250)
  assert.equal(await server.exited, 0)
})
