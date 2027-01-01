/** The plain lists of words for filters: types, subtypes, supertypes and rarities, in /v2, /ja/v2 and, without rarities, /v1. */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { everything, get, json } from './client.ts'

const READ: Record<string, (card: any) => string[]> = { types: (card) => card.types ?? [], subtypes: (card) => card.subtypes ?? [], supertypes: (card) => [card.supertype], rarities: (card) => (card.rarity ? [card.rarity] : []) }
const FIELD: Record<string, string> = { types: 'types', subtypes: 'subtypes', supertypes: 'supertype', rarities: 'rarity' }
const { japanese } = await json('/health')

for (const base of ['/v2', '/ja/v2']) {
  const skip = base === '/ja/v2' && !japanese && 'this server has no Japanese cards'
  const cards = skip ? [] : await everything(`${base}/cards`)
  for (const [name, read] of Object.entries(READ)) {
    test(`${base}/${name} names exactly what cards use, once and in order`, { skip }, async () => {
      const { data } = await json(`${base}/${name}`)
      assert.deepEqual(data, [...new Set(cards.flatMap(read))].sort())
      assert.ok(data.every((word: string) => word.trim() === word && word !== ''))
    })
    test(`every word of ${base}/${name} finds its cards`, { skip }, async () => {
      // A search does not tell "ex" from "EX".
      const same = (word: string) => word.toLowerCase()
      for (const word of (await json(`${base}/${name}`)).data) {
        const { totalCount } = await json(`${base}/cards?pageSize=1&q=${encodeURIComponent(`!${FIELD[name]}:"${word}"`)}`)
        assert.equal(totalCount, cards.filter((card) => read(card).some((one) => same(one) === same(word))).length, word)
      }
    })
    test(`${base}/${name} has nothing below it and no parameters`, { skip }, async () => {
      assert.equal((await get(`${base}/${name}/Fire`, { undescribed: 'address' })).status, 404)
      assert.deepEqual(await (await get(`${base}/${name}?page=0&q=(`, { undescribed: 'parameter' })).json(), await json(`${base}/${name}`))
    })
  }
}

test('version 1 has the same lists under their own names, and no rarities', async () => {
  for (const name of ['types', 'subtypes', 'supertypes']) assert.deepEqual(await json(`/v1/${name}`), { [name]: (await json(`/v2/${name}`)).data })
  assert.equal((await get('/v1/rarities', { undescribed: 'address' })).status, 404)
})
