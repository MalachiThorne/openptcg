/** /health, which owners and the checks from outside watch. */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { get, json } from './client.ts'

const health = await json('/health')

test('it counts what the lists have', async () => {
  const total = async (path: string) => (await json(`${path}?pageSize=1`)).totalCount
  assert.deepEqual([health.ok, health.cards, health.sets], [true, await total('/v2/cards'), await total('/v2/sets')])
  if (health.japanese) assert.deepEqual(health.japanese, { cards: await total('/ja/v2/cards'), sets: await total('/ja/v2/sets') })
  else assert.equal((await get('/ja/v2/cards')).status, 404)
})

test('prices without a date, or more than three days old, are stale', () => {
  for (const { updatedAt, stale } of Object.values<any>(health.prices)) {
    const days = updatedAt && (Date.now() - Date.parse(`${updatedAt.replaceAll('/', '-')}T00:00:00Z`)) / 86_400_000
    assert.equal(stale, !updatedAt || days > 3)
  }
})

test('it takes no parameters and has nothing below it', async () => {
  assert.equal((await (await get('/health?cards=0', { undescribed: 'parameter' })).json() as any).cards, health.cards)
  assert.equal((await get('/health/more', { undescribed: 'address' })).status, 404)
})
