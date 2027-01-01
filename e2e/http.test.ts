/** What browsers, caches and older apps rely on. */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { get, json } from './client.ts'

test('a web page on any site may use it, also with an API key', async () => {
  for (const path of ['/v2/cards/base1-4', '/v2/cards/none', '/v1/sets']) assert.equal((await get(path)).headers.get('access-control-allow-origin'), '*', path)
  const asked = await get('/v2/cards', { method: 'OPTIONS', headers: { Origin: 'https://app.example', 'Access-Control-Request-Method': 'GET', 'Access-Control-Request-Headers': 'x-api-key' } })
  assert.ok(asked.ok)
  assert.match(asked.headers.get('access-control-allow-headers')!, /x-api-key/i)
  assert.match(asked.headers.get('access-control-allow-methods')!, /GET/)
  assert.equal((await get('/v2/types', { headers: { 'X-Api-Key': 'anything' } })).status, 200)
})

test('it can only be read', async () => {
  for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) assert.equal((await get('/v2/cards', { method })).status, 405, method)
})

test('HEAD gives the headers of GET and no body', async () => {
  const [head, full] = await Promise.all([get('/v2/sets/base1', { method: 'HEAD' }), get('/v2/sets/base1')])
  assert.equal(head.status, 200)
  assert.equal(await head.text(), '')
  for (const name of ['content-type', 'etag', 'cache-control']) assert.equal(head.headers.get(name), full.headers.get(name), name)
})

test('an unchanged answer is not sent twice', async () => {
  for (const path of ['/v2/cards/base1-4', '/v2/sets?pageSize=5', '/v2/types', '/v1/cards/base1-4']) {
    const etag = (await get(path)).headers.get('etag')
    assert.ok(etag, path)
    const again = await get(path, { headers: { 'If-None-Match': etag } })
    assert.equal(again.status, 304, path)
    assert.equal(await again.text(), '')
    assert.equal((await get(path, { headers: { 'If-None-Match': '"other"' } })).status, 200, path)
  }
})

test('compressed and plain answers are the same', async () => {
  const [small, plain] = await Promise.all(['gzip', 'identity'].map((encoding) => get('/v2/sets', { headers: { 'Accept-Encoding': encoding } })))
  assert.equal(small!.headers.get('content-encoding'), 'gzip')
  assert.equal(plain!.headers.get('content-encoding'), null)
  assert.match(small!.headers.get('vary')!, /accept-encoding/i)
  assert.deepEqual(await small!.json(), await plain!.json())
})

test('odd addresses get an answer, never a crash', async () => {
  for (const path of ['/', '/v2', '/v3/cards', '/v2/cards/a/b/c']) assert.equal((await get(path, { undescribed: 'address' })).status, 404, path)
  for (const path of ['/v2/cards/%', '/v2/cards/..%2f..%2fpackage.json', '/v2/cards?q=%00', `/v2/cards?q=${'('.repeat(2000)}`, '/v2/cards/__proto__']) await get(path)
  await get('/v1/cards?constructor=x', { undescribed: 'parameter' })
  assert.equal((await json('/health')).ok, true)
})

test('v1 still answers in its own shape', async () => {
  const response = await get('/v1/cards?name=charizard&setCode=base1')
  const { cards } = await response.json() as any
  assert.deepEqual(cards.map((card: any) => [card.id, card.setCode, card.subtype]), [['base1-4', 'base1', 'Stage 2']])
  assert.equal(response.headers.get('total-count'), '1')
  assert.equal((await json('/v1/cards/base1-4')).card.name, 'Charizard')
  assert.equal((await json('/v1/sets/base1')).set.code, 'base1')
  assert.ok((await json('/v1/types')).types.includes('Fire'))
  assert.equal((await get('/v1/cards/none')).status, 404)
})
