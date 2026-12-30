/** Checks every file in corrections/, so a slip in one is caught before it is merged. The messages are for people who do not write code. */
import assert from 'node:assert/strict'
import { readdir, readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { loadCards, loadStore } from '../src/load.ts'
import { buildStore } from '../src/store.ts'
import type { Correction } from '../src/types.ts'

const folder = new URL('../corrections/', import.meta.url)
const { datasets, links } = await loadCards()
const plain = buildStore(datasets, links)
const LINKS: Record<string, 'tp' | 'cm'> = { tcgplayerProduct: 'tp', cardmarketProduct: 'cm' }
const CORRECTABLE = ['name', 'supertype', 'subtypes', 'level', 'hp', 'types', 'evolvesFrom', 'evolvesTo', 'rules', 'ancientTrait', 'abilities', 'attacks', 'weaknesses', 'resistances', 'retreatCost', 'convertedRetreatCost', 'number', 'artist', 'rarity', 'flavorText', 'nationalPokedexNumbers', 'legalities', 'regulationMark', 'images']
const kind = (value: unknown) => (Array.isArray(value) ? 'list' : typeof value)
const kinds = new Map(CORRECTABLE.map((field) => [field, kind(plain.cards.find((card) => card[field as 'name'] !== undefined)?.[field as 'name'])]))

/** What is wrong with one correction, in plain words. */
function problems(setId: string, id: string, correction: Correction): string[] {
  const card = plain.cardById.get(id)
  if (!card) return [`there is no card "${id}"`]
  const found = card.set.id === setId ? [] : [`"${id}" belongs in corrections/${card.set.id}.json`]
  for (const [field, value] of Object.entries(correction)) {
    const link = LINKS[field]
    const expected = link ? 'number' : kinds.get(field)
    const now = link ? links[id]?.[link] : card[field as 'name']
    if (field === 'legalities' && value !== null && 'standard' in Object(value)) found.push(`${id}: "standard" is worked out from the regulation mark, so correct "regulationMark" instead and leave "standard" out`)
    else if (!expected) found.push(`${id}: "${field}" is not a field that can be corrected`)
    else if (value !== null && kind(value) !== expected) found.push(`${id}: "${field}" should be a ${expected}, like ${JSON.stringify(plain.cards.find((c) => c[field as 'name'] !== undefined)?.[field as 'name'] ?? 84198)}`)
    else if (JSON.stringify(value ?? undefined) === JSON.stringify(now)) found.push(`${id}: "${field}" already has this value, so the correction can go`)
  }
  return found
}

for (const name of await readdir(folder)) {
  test(`corrections/${name}`, async () => {
    const corrections = JSON.parse(await readFile(new URL(name, folder), 'utf8')) as Record<string, Correction>
    assert.deepEqual(Object.entries(corrections).flatMap(([id, correction]) => problems(name.replace('.json', ''), id, correction)), [])
  })
}

test('mistakes in a correction are explained', () => {
  const bad = (setId: string, id: string, correction: object) => problems(setId, id, correction as Correction).join()
  assert.match(bad('base1', 'base1-999', {}), /no card "base1-999"/)
  assert.match(bad('base2', 'base1-4', { hp: '10' }), /belongs in corrections\/base1.json/)
  assert.match(bad('base1', 'base1-4', { hp: 10 }), /"hp" should be a string/)
  assert.match(bad('base1', 'base1-4', { types: 'Fire' }), /"types" should be a list/)
  assert.match(bad('base1', 'base1-4', { hitpoints: '10' }), /not a field/)
  assert.match(bad('base1', 'base1-4', { hp: '120' }), /already has this value/)
  assert.match(bad('sv3', 'sv3-125', { legalities: { unlimited: 'Legal', standard: 'Legal' } }), /"standard" is worked out from the regulation mark, so correct "regulationMark" instead/)
  assert.equal(bad('base1', 'base1-4', { hp: '10', tcgplayerProduct: 1, artist: null }), '')
})

test('a correction changes only what it names, and later files win', () => {
  const store = buildStore(datasets, links, 'original', [{ 'base1-4': { artist: 'A', tcgplayerProduct: 5 } }, { 'base1-4': { artist: 'B', flavorText: null } }])
  const before = plain.cardById.get('base1-4')!, after = store.cardById.get('base1-4')!
  assert.equal(after.artist, 'B')
  assert.equal(after.flavorText, undefined)
  assert.equal(after.hp, before.hp)
  assert.deepEqual(store.links['base1-4'], { ...links['base1-4'], tp: 5 })
  assert.equal(plain.links['base1-4']!.tp, links['base1-4']!.tp)
})

test("a corrected picture is kept when the other pictures come from TCGdex", () => {
  const picture = { small: 'https://example.com/s.png', large: 'https://example.com/l.png' }
  const store = buildStore(datasets, links, 'tcgdex', [{ 'base1-4': { images: picture } }])
  assert.deepEqual(store.cardById.get('base1-4')!.images, picture)
  assert.match(store.cardById.get('base1-5')!.images.small, /assets\.tcgdex\.net/)
})

test('corrections and filled gaps reach the cards the server sends', async () => {
  const store = await loadStore('original')
  assert.equal(store.cardById.get('me55-96')!.evolvesFrom, 'Zorua')
  assert.deepEqual(store.cardById.get('svp-144')!.nationalPokedexNumbers, [1020])
  assert.ok(store.cards.filter((card) => !card.artist).length < 700)
})
