/** /v2/cards and /v2/cards/{id}. Each search is checked against the cards it brings back. */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { json, search } from './client.ts'
import { behavesAsList } from './list.ts'

behavesAsList('/v2/cards', { known: 'base1-4', word: 'charizard' })

const hp = (card: any) => Number(card.hp)
/** From docs/search.md. Every card found must pass, and the opposite search must find all the others. */
const SEARCHES: Record<string, (card: any) => boolean> = {
  'name:pikachu': (c) => /pikachu/i.test(c.name),
  'name:"mr. mime"': (c) => /mr\. mime/i.test(c.name),
  'name:charm*': (c) => /\bcharm/i.test(c.name),
  'name:pikach?': (c) => /\bpikach.\b/i.test(c.name),
  '!name:pikachu': (c) => c.name === 'Pikachu',
  'hp:[60 TO 120]': (c) => hp(c) >= 60 && hp(c) <= 120,
  'hp:{60 TO 120}': (c) => hp(c) > 60 && hp(c) < 120,
  'hp:[120 TO *]': (c) => hp(c) >= 120,
  'set.id:base1': (c) => c.set.id === 'base1',
  'attacks.name:thunderbolt': (c) => c.attacks.some((a: any) => /thunderbolt/i.test(a.name)),
  'name:pikachu types:lightning': (c) => /pikachu/i.test(c.name) && c.types.includes('Lightning'),
  'name:pikachu OR name:raichu': (c) => /pikachu|raichu/i.test(c.name),
  'name:pikachu -set.id:base1': (c) => /pikachu/i.test(c.name) && c.set.id !== 'base1',
  '(name:pikachu OR name:raichu) set.id:base1': (c) => /pikachu|raichu/i.test(c.name) && c.set.id === 'base1',
}
const { totalCount: all } = await json('/v2/cards?pageSize=1')
for (const [q, fits] of Object.entries(SEARCHES)) {
  test(q, async () => {
    const [found, others] = await Promise.all([search(q), search(`-(${q})`)])
    assert.ok(found.totalCount > 0)
    for (const card of found.data) assert.ok(fits(card), `${card.id} ${card.name}`)
    for (const card of others.data) assert.ok(!card.hp && q.startsWith('hp') || !card.attacks && q.startsWith('attacks') || !fits(card), `${card.id} ${card.name} was not found`)
    assert.equal(found.totalCount + others.totalCount, all)
  })
}

test('accents and case do not matter', async () => {
  const [plain, accented] = await Promise.all([search('name:"poke ball"'), search('name:"POKÉ BALL"')])
  assert.ok(plain.totalCount > 0)
  assert.deepEqual(plain, accented)
})

test('sorting follows the fields in order, in both directions', async () => {
  const { data } = await search('name:charizard', '&orderBy=-set.releaseDate,number')
  assert.ok(data.length > 50)
  for (const [i, card] of data.slice(1).entries()) {
    const before = data[i]
    assert.ok(before.set.releaseDate >= card.set.releaseDate, `${before.id} before ${card.id}`)
    if (before.set.id === card.set.id && /^\d+$/.test(before.number + card.number)) assert.ok(Number(before.number) <= Number(card.number), `${before.id} before ${card.id}`)
  }
})

test('fields inside other fields can be chosen', async () => {
  const { data } = await search('id:base1-4', '&select=id,name,set.name,attacks.name')
  assert.deepEqual(data, [{ id: 'base1-4', name: 'Charizard', set: { name: 'Base' }, attacks: [{ name: 'Fire Spin' }] }])
})

test('without an order, cards come by the digits in their number', async () => {
  const digits = (card: any) => Number(/\d+/.exec(card.number)?.[0] ?? Infinity)
  const numbers = (await json('/v2/cards?page=3')).data.map(digits)
  assert.deepEqual(numbers, numbers.toSorted((a: number, b: number) => a - b))
  const gallery = (await search('set.id:swsh12pt5gg', '&orderBy=number')).data.map((card: any) => card.number)
  assert.deepEqual(gallery.slice(0, 3), ['GG01', 'GG02', 'GG03'])
})

test('a whole deck is looked up at once', async () => {
  const wanted = Array.from({ length: 102 }, (_, i) => `base1-${i + 1}`)
  const { data, totalCount } = await search(wanted.map((id) => `id:${id}`).join(' OR '))
  assert.equal(totalCount, 102)
  assert.deepEqual(data.map((card: any) => card.id).sort(), wanted.sort())
})

test('a Japanese card is not among them', async () => {
  assert.equal((await search('name:ピカチュウ')).totalCount, 0)
})
