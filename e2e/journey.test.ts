/** What a collection app does: download the sets, then the cards of each, then open single cards. */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { everything, get, json, search } from './client.ts'

const cards = await everything('/v2/cards'), sets = await everything('/v2/sets')
const japanese = (await json('/health')).japanese ? { cards: await everything('/ja/v2/cards'), sets: await everything('/ja/v2/sets') } : undefined
const bySet = Map.groupBy(cards, (card) => card.set.id)

test('paging through brings every card exactly once', async () => {
  const { totalCount } = await json('/v2/cards?pageSize=1')
  assert.equal(cards.length, totalCount)
  assert.equal(new Set(cards.map((card) => card.id)).size, totalCount)
  const health = await json('/health')
  assert.deepEqual([health.cards, health.sets], [cards.length, sets.length])
})

test('every set has the cards it says it has, and every card the set it is in', () => {
  assert.deepEqual([...bySet.keys()].sort(), sets.map((set) => set.id).sort())
  for (const set of sets) {
    const inside = bySet.get(set.id)!
    assert.equal(inside.length, set.total, `${set.id} says ${set.total}`)
    for (const card of inside) assert.deepEqual(card.set, set)
  }
})

test('every Japanese card is in the set it says, and none has the ID of an English one', { skip: !japanese && 'this server has no Japanese cards' }, () => {
  assert.ok(japanese!.cards.length > 11_000)
  for (const set of japanese!.sets) assert.equal(japanese!.cards.filter((card) => card.set.id === set.id).length, set.total, set.id)
  const known = new Set([...cards, ...sets].map((item) => item.id))
  assert.deepEqual([...japanese!.cards, ...japanese!.sets].filter((item) => known.has(item.id)), [], 'an app may keep both in one list')
})

test('searching for a set gives the same cards as the full list', async () => {
  for (const id of ['base1', 'swsh12pt5gg', 'svp', 'clv', 'tkxyn']) {
    const { data } = await search(`set.id:${id}`)
    assert.deepEqual(data.map((card: any) => card.id).sort(), bySet.get(id)!.slice(0, 250).map((card) => card.id).sort(), id)
  }
})

test('a card and a set opened on their own are the same as in the list', async () => {
  // The first and last card of every set.
  const sample = [...bySet.values()].flatMap((list) => [list[0], list.at(-1)])
  const queue = [...sample.map((card) => [`/v2/cards/${encodeURIComponent(card.id)}`, card]), ...sets.map((set) => [`/v2/sets/${encodeURIComponent(set.id)}`, set])] as [string, object][]
  await Promise.all(Array.from({ length: 6 }, async () => {
    for (let next = queue.pop(); next; next = queue.pop()) assert.deepEqual((await json(next[0])).data, next[1], next[0])
  }))
})

test('the filter lists name exactly what cards use', async () => {
  for (const [name, read] of Object.entries({ types: (c: any) => c.types ?? [], subtypes: (c: any) => c.subtypes ?? [], supertypes: (c: any) => [c.supertype], rarities: (c: any) => (c.rarity ? [c.rarity] : []) })) {
    assert.deepEqual([...(await json(`/v2/${name}`)).data].sort(), [...new Set(cards.flatMap(read))].sort(), name)
  }
})

test('a price link leads to the shop', async (t) => {
  const priced = cards.filter((card) => card.tcgplayer || card.cardmarket)
  if (!priced.length) return t.skip('this server has no prices')
  for (const [shop, host] of [['tcgplayer', 'tcgplayer.com'], ['cardmarket', 'cardmarket.com']] as const) {
    const card = priced.find((one) => one[shop])
    if (!card) continue
    const link = new URL(card[shop].url)
    assert.equal(link.pathname, `/prices/${shop}/${card.id}`)
    const response = await get(link.pathname)
    assert.equal(response.status, 302)
    assert.ok(new URL(response.headers.get('location')!).hostname.endsWith(host))
  }
  assert.equal((await get('/prices/tcgplayer/none')).status, 404)
})
