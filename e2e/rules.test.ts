/** What browsers, caches and older apps rely on, tried at every address of docs/openapi.yaml. What a single answer shows is checked in rules.ts, for every answer of every test. */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { get, inFront, json } from './client.ts'
import { exampleOf, paths } from './contract.ts'

const health = await json('/health')
const cannot = (path: string) => path === '/v2/cards/{id}/prices' ? !health.history : path.startsWith('/ja/') && !health.japanese
/** One address for each in the description, and the usual mistakes. */
const ADDRESSES = [...paths.filter((path) => !cannot(path)).map(exampleOf), '/v2/cards/none', '/v2/cards?page=0', '/v1/cards/none', '/v2/cards/%FF', '/v2/cards?q=name:pikachu&pageSize=5']

/** These differ from answer to answer. */
const PASSING = /^(date|age|connection|keep-alive|transfer-encoding|ratelimit-.+|retry-after|cf-.+|server-timing|report-to|nel)$/
const lasting = (response: Response) => Object.fromEntries([...response.headers].filter(([name]) => !PASSING.test(name)))
/** Node asks for compressed answers by itself, and then hides how long they were. */
const PLAIN = { 'Accept-Encoding': 'identity' }

test('an address and headers that are too long together are a 431 everywhere', { skip: inFront && 'the web server in front may have a limit of its own' }, async () => {
  for (const path of ADDRESSES) assert.equal((await get(path, { headers: { 'X-Long': 'x'.repeat(20_000) } })).status, 431, path)
})

test('a slash at the end of an address makes no difference', async () => {
  for (const path of ADDRESSES.filter((path) => path !== '/health')) {
    const url = new URL(path, 'http://localhost'), [plain, slash] = await Promise.all([get(path), get(`${url.pathname}/${url.search}`)])
    assert.equal(slash.status, plain.status, path)
    assert.equal(await slash.text(), await plain.text(), path)
  }
  assert.equal((await get('/health/')).status, 200)
})

for (const path of ADDRESSES) {
  test(`${path} keeps the rules`, async () => {
    const plain = await get(path, { headers: PLAIN }), text = await plain.text()

    const head = await get(path, { method: 'HEAD', headers: PLAIN })
    assert.equal(head.status, plain.status, 'HEAD is answered like GET')
    assert.deepEqual(lasting(head), lasting(plain), 'HEAD has the headers of GET')

    const zipped = await get(path, { headers: { 'Accept-Encoding': 'gzip' } })
    if (text.length > 2000) assert.equal(zipped.headers.get('content-encoding'), 'gzip')
    assert.equal(plain.headers.get('content-encoding'), null)
    // How long the server has been there is not part of this, but prices could arrive in between.
    if (path !== '/health') assert.equal(await zipped.text(), text, 'compressed and plain are the same answer')

    const tag = plain.headers.get('etag')
    for (const sent of tag ? [tag, tag.replace('W/', ''), `"other", ${tag}`, '*'] : ['*']) {
      const again = await get(path, { headers: { 'If-None-Match': sent } })
      assert.equal(again.status, tag ? 304 : plain.status, `If-None-Match: ${sent}`)
      if (tag) assert.equal(again.headers.get('etag'), tag)
    }
    if (tag) assert.equal((await get(path, { headers: { 'If-None-Match': '"other"' } })).status, plain.status)

    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) assert.equal((await get(path, { method })).status, 405, `${method}: the API can only be read`)
    const asked = await get(path, { method: 'OPTIONS', headers: { Origin: 'https://app.example', 'Access-Control-Request-Method': 'GET', 'Access-Control-Request-Headers': 'x-api-key' } })
    assert.equal(asked.status, 204, 'a browser may ask first')
    assert.match(asked.headers.get('access-control-allow-methods')!, /GET/)
    assert.match(asked.headers.get('access-control-allow-headers')!, /x-api-key/i)
    assert.equal((await get(path, { headers: { 'X-Api-Key': 'anything' } })).status, plain.status, 'a key from the original API is ignored')
  })
}

const LIMIT_MS = 500
/** A busy computer can only make an answer slower, so the fastest of a few counts. The way to the server and back is taken off. */
async function fastest(path: (turn: number) => string): Promise<number> {
  let best = Infinity
  for (let turn = 0; turn < 5 && best > LIMIT_MS / 10; turn++) {
    const started = performance.now()
    await get(path(turn), { undescribed: path(turn).includes('turn=') ? 'parameter' : undefined })
    best = Math.min(best, performance.now() - started)
  }
  return best
}
test(`every address answers within ${LIMIT_MS} ms`, async () => {
  const way = await fastest(() => '/health')
  for (const path of ADDRESSES) {
    // Otherwise the second try would only get the first answer once more.
    const again = (turn: number) => path === '/health' || path.includes('%FF') ? path : `${path}${path.includes('?') ? '&' : '?'}turn=${turn}${process.pid}`
    const ms = await fastest(again) - way
    assert.ok(ms < LIMIT_MS, `${path} takes ${Math.round(ms)} ms`)
  }
})
