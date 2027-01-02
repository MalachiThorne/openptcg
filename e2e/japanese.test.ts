/** Everything under /ja/v2. The lists of words are in lists.test.ts. */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { everything, get, json } from './client.ts'
import { behavesAsList } from './list.ts'

const skip = !(await json('/health')).japanese && 'this server has no Japanese cards'
behavesAsList('/ja/v2/cards', { known: 'SV3_ja-66', word: 'リザードン', skip })
behavesAsList('/ja/v2/sets', { known: 'SV3_ja', word: 'スターターセット', skip })

test('every Japanese card is in the set it says, and none has the ID of an English one', { skip }, async () => {
  const [cards, sets] = [await everything('/ja/v2/cards'), await everything('/ja/v2/sets')]
  assert.ok(cards.length > 11_000)
  for (const set of sets) assert.equal(cards.filter((card) => card.set.id === set.id).length, set.total, set.id)
  const known = new Set([...await everything('/v2/cards'), ...await everything('/v2/sets')].map((item) => item.id))
  assert.deepEqual([...cards, ...sets].filter((item) => known.has(item.id)), [], 'an app may keep both in one list')
})

test('Japanese cards are searched in Japanese', { skip }, async () => {
  const { data, totalCount } = await json(`/ja/v2/cards?q=${encodeURIComponent('name:ピカチュウ hp:[60 TO *]')}&orderBy=-set.releaseDate`)
  assert.ok(totalCount > 20)
  for (const card of data) assert.ok(card.name.includes('ピカチュウ') && Number(card.hp) >= 60, `${card.id} ${card.name}`)
})

test('a Japanese card has no prices and no rules about tournaments, and is only at its own address', { skip }, async () => {
  const { data } = await json('/ja/v2/cards/SV3_ja-66')
  assert.deepEqual([data.tcgplayer, data.cardmarket, data.legalities, data.set.legalities], [undefined, undefined, {}, {}])
  assert.equal((await get('/v2/cards/SV3_ja-66')).status, 404)
  for (const path of ['/ja/v2/cards/base1-4', '/ja/v2/sets/base1']) assert.equal((await get(path)).status, 404, path)
  for (const path of ['/ja', '/ja/v2', '/ja/v1/cards', '/ja/health', '/ja/v2/cards/SV3_ja-66/prices']) assert.equal((await get(path, { undescribed: 'address' })).status, 404, path)
})
