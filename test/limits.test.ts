/** Nobody can slow the server down for others: request limits, heavy searches, and the numbers about use. */
import assert from 'node:assert/strict'
import { connect } from 'node:net'
import { networkInterfaces } from 'node:os'
import { test } from 'node:test'
import { addressOf, createLimiter } from '../src/limit.ts'
import { secretSetting } from '../src/settings.ts'
import { start } from './server.ts'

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
  for (const path of ['/v2/cards?q=/health', '/v2/cards/health', '/prices/tcgplayer/health']) assert.equal((await from('203.0.113.1', path)).status, 429, path)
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
  assert.equal((await server.get('/metrics', { undescribed: 'address' })).status, 404)
  assert.equal((await server.get('/usage', { undescribed: 'address' })).status, 404)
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
