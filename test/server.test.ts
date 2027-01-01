/** The real server over HTTP: settings, connections, compression and answers that are sent again. */
import assert from 'node:assert/strict'
import { writeFile } from 'node:fs/promises'
import { connect } from 'node:net'
import { join } from 'node:path'
import { test } from 'node:test'
import { acceptsGzip } from '../src/http.ts'
import { addressSetting, choiceSetting, numberSetting } from '../src/settings.ts'
import { CARD, saved, start, today } from './server.ts'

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
  const response = await server.get('/v2/types', { unchecked: true })
  assert.equal(response.status, 500)
  assert.equal(response.headers.get('access-control-allow-origin'), '*')
  assert.match(await response.text(), /"code":500/)
  await server.until(/TypeError: our_slip/)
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
