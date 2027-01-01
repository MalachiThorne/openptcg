/** What a collection app does: download the sets, then the cards of each, then open single cards. */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { everything, json, search } from './client.ts'

const cards = await everything('/v2/cards'), sets = await everything('/v2/sets')
const bySet = Map.groupBy(cards, (card) => card.set.id)

test('paging through brings every card exactly once', async () => {
  const { totalCount } = await json('/v2/cards?pageSize=1')
  assert.equal(cards.length, totalCount)
  assert.equal(new Set(cards.map((card) => card.id)).size, totalCount)
})

test('every set has the cards it says it has, and every card the set it is in', () => {
  assert.deepEqual([...bySet.keys()].sort(), sets.map((set) => set.id).sort())
  for (const set of sets) {
    const inside = bySet.get(set.id)!
    assert.equal(inside.length, set.total, `${set.id} says ${set.total}`)
    for (const card of inside) assert.deepEqual(card.set, set)
  }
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
