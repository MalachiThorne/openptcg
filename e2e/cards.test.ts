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
  'name:pikachu OR set.id:base1': (c) => /pikachu/i.test(c.name) || c.set.id === 'base1',
  'types:fire OR hp:[300 TO *]': (c) => (c.types ?? []).includes('Fire') || hp(c) >= 300,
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

test('the words of a phrase stand next to each other, in this order', async () => {
  const { data } = await search('name:"charizard ex"')
  assert.ok(data.length > 0 && data.every((card: any) => /charizard[ -]ex/i.test(card.name)))
  assert.equal((await search('name:"ex charizard"')).totalCount, 0)
})

test('accents and case do not matter', async () => {
  const [plain, accented] = await Promise.all([search('name:"poke ball"'), search('name:"POKÉ BALL"')])
  assert.ok(plain.totalCount > 0)
  assert.deepEqual(plain, accented)
})

const digits = (card: any) => Number(/\d+/.exec(card.number)?.[0] ?? Infinity)
/** Whether no card comes before one that it should come after. */
const inOrder = (cards: any[], compare: (a: any, b: any) => number) => cards.slice(1).every((card, i) => compare(cards[i], card) <= 0)

test('each sort field decides between cards that are equal in the ones before, in its own direction', async () => {
  const { data: newest } = await search('name:charizard', '&orderBy=-set.releaseDate,-number')
  const date = (card: any) => Date.parse(card.set.releaseDate)
  assert.ok(inOrder(newest, (a, b) => date(b) - date(a) || digits(b) - digits(a)))
  const { data: names } = await search('set.id:sm1', '&orderBy=name,-number')
  assert.ok(inOrder(names, (a, b) => a.name.localeCompare(b.name, 'en') || digits(b) - digits(a)))
  assert.ok(new Set(names.map((card: any) => card.name)).size < names.length, 'some have the same name')
})

test('cards without the sort field come last, in both directions', async () => {
  for (const [order, sign] of [['hp', 1], ['-hp', -1]] as const) {
    const values = (await search('set.id:base1', `&orderBy=${order}`)).data.map((card: any) => (card.hp === undefined ? Infinity : sign * hp(card)))
    assert.deepEqual(values, values.toSorted((a: number, b: number) => (a === b ? 0 : a - b)), order)
    assert.ok(values.includes(Infinity))
  }
})

test('numbers with letters, such as H4, are sorted by their digits', async () => {
  const { data } = await search('set.id:ecard2', '&orderBy=number')
  assert.ok(data.some((card: any) => /^[A-Z]/.test(card.number)))
  assert.ok(inOrder(data, (a, b) => digits(a) - digits(b)))
})

test('fields inside other fields can be chosen', async () => {
  const { data } = await search('id:base1-4', '&select=id,name,set.name,attacks.name')
  assert.deepEqual(data, [{ id: 'base1-4', name: 'Charizard', set: { name: 'Base' }, attacks: [{ name: 'Fire Spin' }] }])
})

test('without an order, cards come by the digits in their number', async () => {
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
