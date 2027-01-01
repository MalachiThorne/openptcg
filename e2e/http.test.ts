/** Odd addresses, and the older version of the API. */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { get, json } from './client.ts'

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
