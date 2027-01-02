/** The older version of the API. What the original answered is replayed in test/v1.test.ts. What it did with odd pages and filters nobody wrote down, so that here is only what ours does. */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { get, json } from './client.ts'

const list = async (path: string) => {
  const { headers, ...response } = await get(path).then(async (answer) => ({ headers: answer.headers, body: await answer.json() as any }))
  const items = response.body.cards ?? response.body.sets as any[]
  return { items, ids: items.map((item: any) => item.id ?? item.code) as string[], size: Number(headers.get('page-size')), count: Number(headers.get('count')), total: Number(headers.get('total-count')) }
}

test('cards and sets have their own shape', async () => {
  const { items, total } = await list('/v1/cards?name=charizard&setCode=base1')
  assert.deepEqual(items.map((card: any) => [card.id, card.setCode, card.subtype]), [['base1-4', 'base1', 'Stage 2']])
  assert.equal(total, 1)
  assert.deepEqual((await json('/v1/cards/base1-4')).card, items[0], 'one is the same alone as in the list')
  assert.deepEqual((await json('/v1/sets/base1')).set, (await list('/v1/sets?code=base1')).items[0])
})

test('it has the same cards and sets as version 2', async () => {
  assert.equal((await list('/v1/cards?pageSize=1')).total, (await json('/v2/cards?pageSize=1')).totalCount)
  assert.deepEqual((await list('/v1/sets')).ids, (await json('/v2/sets')).data.map((set: any) => set.id))
})

test('| means either and , means both', async () => {
  const { items } = await list('/v1/cards?name=pikachu|raichu&setCode=base1')
  assert.deepEqual(items.map((card: any) => card.name).sort(), ['Pikachu', 'Raichu'])
  const both = await list('/v1/cards?name=pikachu,zekrom')
  assert.ok(both.total > 0 && both.items.every((card: any) => /pikachu/i.test(card.name) && /zekrom/i.test(card.name)))
})

test('numbers are compared with gt, gte, lt and lte', async () => {
  const hp = async (filter: string) => (await list(`/v1/cards?setCode=base1&supertype=pokémon&hp=${filter}`)).items.map((card: any) => Number(card.hp))
  const all = (await list('/v1/cards?setCode=base1&supertype=pokémon')).items.map((card: any) => Number(card.hp))
  for (const [filter, fits] of Object.entries<(hp: number) => boolean>({ gt100: (n) => n > 100, gte100: (n) => n >= 100, lt40: (n) => n < 40, lte40: (n) => n <= 40, 100: (n) => n === 100 })) {
    assert.deepEqual((await hp(filter)).sort(), all.filter(fits).sort(), filter)
  }
})

test('pages join up, and the headers count', async () => {
  const whole = await list('/v1/cards?setCode=base1|base2'), parts = await Promise.all([1, 2].map((page) => list(`/v1/cards?setCode=base1|base2&pageSize=50&page=${page}`)))
  assert.deepEqual([whole.size, whole.count, whole.items.length], [100, 100, 100], 'a hundred cards by default')
  assert.deepEqual(parts.flatMap(({ ids }) => ids), whole.ids)
  assert.deepEqual(parts.map(({ size, count, total }) => [size, count, total]), [[50, 50, whole.total], [50, 50, whole.total]])
  assert.deepEqual((await list('/v1/cards?page=99999')).ids, [])
  assert.equal((await list('/v1/cards?pageSize=5000')).size, 1000)
  assert.equal((await list('/v1/sets')).size, 1000)
})

test('a page that makes no sense is taken as the first, and a size as the usual one', async () => {
  const first = await list('/v1/cards?setCode=base1')
  for (const query of ['page=0', 'page=-1', 'page=x', 'page=', 'pageSize=x', 'pageSize=0', 'page=1.5', 'pageSize=100.9']) {
    const { ids, size } = await list(`/v1/cards?setCode=base1&${query}`)
    assert.deepEqual([ids, size], [first.ids, 100], query)
  }
  assert.equal((await list('/v1/cards?pageSize=-5')).size, 1)
  for (const size of ['1.5', '0.5']) assert.equal((await list(`/v1/cards?pageSize=${size}`)).size, 1, `no half cards: ${size}`)
})

test('an unknown filter finds nothing, and an empty one is ignored', async () => {
  for (const name of ['colour', 'constructor', '__proto__', 'toString']) assert.deepEqual(await (await get(`/v1/cards?${name}=x`, { undescribed: 'parameter' })).json(), { cards: [] }, name)
  assert.deepEqual((await list('/v1/cards?name=')).ids, (await list('/v1/cards')).ids)
})

test('unknown IDs and addresses are a 404', async () => {
  for (const path of ['/v1/cards/none', '/v1/sets/none', '/v1/cards/__proto__', '/v1/cards/SV3_ja-66']) assert.equal((await get(path)).status, 404, path)
  for (const path of ['/v1', '/v1/nothing', '/v1/types/Fire', '/v1/cards/base1-4/prices']) assert.equal((await get(path, { undescribed: 'address' })).status, 404, path)
  assert.equal((await get('/v1/cards/%FF')).status, 400)
})
