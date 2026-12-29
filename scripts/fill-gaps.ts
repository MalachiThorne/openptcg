/**
 * Fills facts the source data leaves out (artist, Pokédex number, flavor text) from TCGdex (MIT). Never changes a fact that is there.
 * Usage: node scripts/fill-gaps.ts <path to tcgdex clone>
 * Writes mapping/facts.json. Corrections made by hand belong in corrections/, which wins over this file.
 */
import { writeFile } from 'node:fs/promises'
import { loadCards } from '../src/load.ts'
import type { Correction } from '../src/types.ts'
import { loadTcgdex, type DexCard } from './tcgdex.ts'

const clone = process.argv[2]
if (!clone) throw new Error('Usage: node scripts/fill-gaps.ts <tcgdex clone>')
const dex = new Map<string, DexCard>()
for (const set of await loadTcgdex(clone)) for (const card of set.cards) dex.set(`${set.serie}/${set.id}/${card.number}`, card)

const { datasets, links } = await loadCards()
const facts: Record<string, Correction> = {}
const cards = new Map(datasets.flatMap((data) => Object.values(data.cards).flat()).map((card) => [card.id, card]))
for (const card of cards.values()) {
  const source = dex.get(links[card.id]?.img ?? '')
  if (!source) continue
  const found: Correction = {}
  if (!card.artist && source.illustrator) found.artist = source.illustrator
  if (card.supertype === 'Pokémon' && !card.nationalPokedexNumbers?.length && source.dexId?.length) found.nationalPokedexNumbers = source.dexId
  if (card.supertype === 'Pokémon' && !card.flavorText && source.description?.en) found.flavorText = source.description.en
  if (Object.keys(found).length) facts[card.id] = found
}
const lines = Object.entries(facts).map(([id, fact]) => `${JSON.stringify(id)}:${JSON.stringify(fact)}`)
await writeFile(new URL('../mapping/facts.json', import.meta.url), `{\n${lines.join(',\n')}\n}\n`)
console.log(`Filled gaps in ${lines.length} cards`)
