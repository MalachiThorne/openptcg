/** Facts that our sources leave out, filled from TCGdex and TCGplayer. */
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import type { Correction, PriceLink, RawCard } from '../src/types.ts'
import { copyProject } from './project.ts'

const card = (number: number, more: Partial<RawCard> = {}): RawCard => ({ id: `x-${number}`, name: 'Mew', number: String(number), supertype: 'Pokémon', hp: '60', images: {}, ...more })

/** Runs the script with these cards, as the weekly update does, and returns what it filled in. */
async function fill(t: TestContext, { cards, links = {}, rarities = {}, corrections = {} }: { cards: RawCard[]; links?: Record<string, PriceLink>; rarities?: Record<number, string>; corrections?: Record<string, Correction> }) {
  const set = { id: 'x', name: 'X', series: 'X', total: cards.length, legalities: {}, releaseDate: '2024/01/01', updatedAt: '', images: {} }
  const project = await copyProject(t, { sets: [set], cards: { x: cards } })
  for (const folder of ['clone/data', 'shops', 'corrections']) await mkdir(join(project, folder), { recursive: true })
  const products = Object.entries(rarities).map(([id, value]) => ({ productId: Number(id), name: 'Mew', imageCount: 1, extendedData: [{ name: 'Rarity', value }] }))
  const files = { 'mapping/links.json': links, 'mapping/facts.json': {}, 'mapping/pictures.json': {}, 'corrections/x.json': corrections, 'shops/groups.json': { results: [{ groupId: 1, name: 'X', publishedOn: '2024-01-01' }] }, 'shops/tp_1.json': { results: products } }
  for (const [name, data] of Object.entries(files)) await writeFile(join(project, name), JSON.stringify(data))
  const run = spawnSync(process.execPath, ['scripts/fill-gaps.ts', join(project, 'clone'), join(project, 'shops')], { cwd: project, encoding: 'utf8' })
  assert.equal(run.status, 0, run.stderr)
  return JSON.parse(await readFile(join(project, 'mapping/facts.json'), 'utf8')) as Record<string, Correction>
}

test("a missing rarity comes from the card's TCGplayer product, and one we have stays", async (t) => {
  const rarities = { 1: 'Common', 2: 'Uncommon', 3: 'Rare', 4: 'Promo', 5: 'Holo Rare', 6: 'Ultra Rare', 7: 'Promo', 9: 'Promo' }
  const cards = [1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => card(n, { name: `Mew ${n}`, ...(n === 7 && { rarity: 'Rare Shiny' }) }))
  const links = Object.fromEntries([1, 2, 3, 4, 5, 6, 7, 9].map((n) => [`x-${n}`, { tp: n }]))
  // Number 9 was linked to the wrong product, and a person gave the right one.
  const facts = await fill(t, { cards, links, rarities, corrections: { 'x-9': { tcgplayerProduct: 1 } } })
  assert.deepEqual(facts, {
    'x-1': { rarity: 'Common' }, 'x-2': { rarity: 'Uncommon' }, 'x-3': { rarity: 'Rare' }, 'x-4': { rarity: 'Promo' }, 'x-5': { rarity: 'Rare Holo' }, 'x-9': { rarity: 'Common' },
  }, 'a word that can mean several of our rarities is not used, and a card without a product gets none')
})

test('the text at the bottom comes from another print of the same card, when all of them agree', async (t) => {
  const attacks = [{ name: 'Psyshot', cost: ['Psychic'], convertedEnergyCost: 1, damage: '30', text: "It's gone." }]
  const text = "It's rare.", print = (n: number, more: Partial<RawCard> = {}) => card(n, { attacks, rarity: 'Common', ...more })
  const same: Partial<RawCard>[] = [{}, { attacks: [{ ...attacks[0]!, text: 'It’s gone.' }] }]
  const other: Partial<RawCard>[] = [{ hp: '70' }, { name: 'Mew ex' }, { types: ['Psychic'] }, { attacks: [{ ...attacks[0]!, damage: '40' }] }, { attacks: [{ ...attacks[0]!, text: 'Something else.' }] }, { abilities: [{ name: 'A', text: 'B', type: 'Ability' }] }, { rules: ['A rule'] }, { supertype: 'Trainer' }]
  const cards = [...same, ...other].map((more, i) => print(i + 1, more))
  const filled = Object.fromEntries(same.map((_, i) => [`x-${i + 1}`, { flavorText: text }]))
  assert.deepEqual(await fill(t, { cards: [...cards, print(20, { flavorText: text }), print(21, { flavorText: 'It’s rare.' })] }), filled, 'the two kinds of apostrophe are the same')
  assert.deepEqual(await fill(t, { cards: [...cards, print(20, { flavorText: text }), print(21, { flavorText: 'Another text.' })] }), {}, 'two answers')
  assert.deepEqual(await fill(t, { cards: [...cards, print(20, { flavorText: 'Wrong.' })], corrections: { 'x-20': { flavorText: text } } }), filled, 'a text that a person corrected')
})
