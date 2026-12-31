/** Searching, sorting, paging and choosing fields. Each search is checked against the cards it brings back. */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { json, search } from './client.ts'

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

test('Japanese cards are searched in Japanese', async (t) => {
  if (!(await json('/health')).japanese) return t.skip('this server has no Japanese cards')
  const { data, totalCount } = await json(`/ja/v2/cards?q=${encodeURIComponent('name:ピカチュウ hp:[60 TO *]')}&orderBy=-set.releaseDate`)
  assert.ok(totalCount > 20)
  for (const card of data) assert.ok(card.name.includes('ピカチュウ') && hp(card) >= 60, `${card.id} ${card.name}`)
  assert.equal((await search('name:ピカチュウ')).totalCount, 0, 'only at the Japanese address')
})

test('nothing found is an empty page, not an error', async () => {
  assert.deepEqual(await search('name:nosuchpokemon'), { data: [], page: 1, pageSize: 250, count: 0, totalCount: 0 })
})

test('sorting follows the fields in order, in both directions', async () => {
  const { data } = await search('name:charizard', '&orderBy=-set.releaseDate,number')
  assert.ok(data.length > 50)
  for (const [i, card] of data.slice(1).entries()) {
    const before = data[i]
    assert.ok(before.set.releaseDate >= card.set.releaseDate, `${before.id} before ${card.id}`)
    if (before.set.id === card.set.id && /^\d+$/.test(before.number + card.number)) assert.ok(Number(before.number) <= Number(card.number), `${before.id} before ${card.id}`)
  }
  const { data: sets } = await json('/v2/sets?orderBy=releaseDate')
  assert.deepEqual(sets.map((set: any) => set.releaseDate), sets.map((set: any) => set.releaseDate).sort())
})

test('pages join up without gaps or repeats', async () => {
  const q = 'name:pikachu', order = '&orderBy=name,set.releaseDate'
  const whole = await search(q, order)
  const pages = await Promise.all([1, 2, 3].map((page) => search(q, `${order}&pageSize=20&page=${page}`)))
  assert.deepEqual(pages.flatMap((page) => page.data), whole.data.slice(0, 60))
  for (const page of pages) assert.deepEqual([page.pageSize, page.count, page.totalCount], [20, 20, whole.totalCount])
  const beyond = await search(q, '&page=9999')
  assert.deepEqual([beyond.data, beyond.count, beyond.totalCount], [[], 0, whole.totalCount])
  assert.equal((await json('/v2/cards?pageSize=9999')).pageSize, 250)
})

test('only the chosen fields come back', async () => {
  const { data } = await search('id:base1-4', '&select=id,name,set.name,attacks.name')
  assert.deepEqual(data, [{ id: 'base1-4', name: 'Charizard', set: { name: 'Base' }, attacks: [{ name: 'Fire Spin' }] }])
  assert.deepEqual((await json('/v2/cards/base1-4?select=name')).data, { name: 'Charizard' })
  assert.deepEqual((await json('/v2/sets/base1?select=id')).data, { id: 'base1' })
})
