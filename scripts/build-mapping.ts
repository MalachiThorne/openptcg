/**
 * Builds mapping/links.json: which TCGplayer and Cardmarket product each card is.
 * Source: a local clone of https://github.com/tcgdex/cards-database (MIT).
 * Usage: node scripts/build-mapping.ts <path to clone>
 */
import { readFile, writeFile } from 'node:fs/promises'
import { link } from './links.ts'
import { loadTcgdex } from './tcgdex.ts'
import type { CardSet, PriceLink, RawCard } from '../src/types.ts'

const clone = process.argv[2]
if (!clone) throw new Error('Usage: node scripts/build-mapping.ts <path to a tcgdex/cards-database clone>')

/** Sets whose names differ between the two projects. */
const SAME_SET: Record<string, string> = { hgss1: 'hgss1', hgss2: 'hgss2', hgss3: 'hgss3', hgss4: 'hgss4', fut20: 'fut2020', svp: 'svp', sve: 'sve', me55c: '30th-c' }

const setKey = (name: string) => name.toLowerCase().replace(/&/g, 'and').replace(/pok[eé]mon|set$|[^a-z0-9]/g, '')
const numberKey = (number: string) => number.toLowerCase().replace(/^([a-z]*)0+(?=\d)/, '$1')
const nameKey = (name: string) => name.normalize('NFD').toLowerCase().replace(/[^a-z0-9]/g, '')

const base = JSON.parse(await readFile(new URL('../data/base.json', import.meta.url), 'utf8')) as { sets: CardSet[]; cards: Record<string, RawCard[]> }
const dexSets = await loadTcgdex(clone)
const byId = new Map(dexSets.map((set) => [set.id, set]))
const byName = new Map(dexSets.map((set) => [setKey(set.name), set]))

const links: Record<string, PriceLink> = {}
const report: string[] = []
let total = 0
for (const set of base.sets) {
  const dex = byId.get(SAME_SET[set.id] ?? '') ?? byName.get(setKey(set.name))
  const cards = base.cards[set.id] ?? []
  total += cards.length
  if (!dex) { report.push(`${set.id}: no matching set`); continue }
  const byNumber = new Map(dex.cards.map((card) => [numberKey(card.number), card]))
  // Some reprint sets are numbered differently. A name that appears once on both sides is still a safe match.
  const uniqueName = (name: string) => cards.filter((c) => nameKey(c.name) === name).length === 1 && dex.cards.filter((c) => nameKey(c.name) === name).length === 1
  let missed = 0
  for (const card of cards) {
    const name = nameKey(card.name)
    // Names must agree too, so a numbering difference can never attach the wrong price.
    const agrees = (other: string) => other.includes(name) || name.includes(other)
    const numbered = byNumber.get(numberKey(card.number))
    const match = numbered && agrees(nameKey(numbered.name)) ? numbered : uniqueName(name) ? dex.cards.find((c) => nameKey(c.name) === name) : undefined
    if (!match) { missed++; continue }
    links[card.id] = link(match, dex)
  }
  if (missed) report.push(`${set.id} (${set.name}): ${missed} of ${cards.length} unmatched`)
}
await writeFile(new URL('../mapping/links.json', import.meta.url), `{\n${Object.entries(links).map(([id, l]) => `${JSON.stringify(id)}:${JSON.stringify(l)}`).join(',\n')}\n}\n`)
const all = Object.values(links)
console.log(report.join('\n'))
console.log(`${all.length} of ${total} cards matched; ${all.filter((l) => l.tp).length} with TCGplayer, ${all.filter((l) => l.cm).length} with Cardmarket`)
