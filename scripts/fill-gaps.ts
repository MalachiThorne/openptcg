/**
 * Fills facts the source data leaves out: artist, Pokédex number and flavor text from TCGdex (MIT), the rarity from TCGplayer, and flavor text from another print of the same card. Never changes a fact that is there.
 * Usage: node scripts/fill-gaps.ts <path to tcgdex clone> [folder to keep the shops' lists in]
 * Writes mapping/facts.json. Corrections made by hand belong in corrections/, which wins over this file.
 */
import { writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { loadCards, loadCorrections } from '../src/load.ts'
import { buildStore } from '../src/store.ts'
import type { Correction, RawCard } from '../src/types.ts'
import { tcgplayerRarities } from './shops.ts'
import { loadTcgdex, type DexCard } from './tcgdex.ts'

/** TCGplayer's words that mean one rarity of ours. Others, such as "Ultra Rare", can be several. */
const RARITIES = new Map([['Common', 'Common'], ['Uncommon', 'Uncommon'], ['Rare', 'Rare'], ['Promo', 'Promo'], ['Holo Rare', 'Rare Holo']])

/** Same name and attacks as an older print, but not the same flavor text. Read from the pictures: the first two are about Liko's and Roy's own Pokémon, and the last has no text. */
const OWN_TEXT = new Set(['svp-191', 'svp-192', 'clc-15'])
const plain = (text = '') => text.replace(/[’‘]/g, "'")
/** Everything a player needs to know about a Pokémon. Two cards with the same are prints of one card. "Free" is how some attacks without a cost are written. */
const sameCard = (card: RawCard) => plain(JSON.stringify([
  card.name, card.hp, card.types, [...(card.subtypes ?? [])].sort(), card.evolvesFrom, card.abilities?.map(({ name, text }) => [name, text]),
  card.attacks?.map(({ name, cost, damage, text }) => [name, cost?.filter((energy) => energy !== 'Free') ?? [], damage ?? '', text ?? '']), card.weaknesses, card.resistances, card.convertedRetreatCost ?? 0,
]))

const clone = process.argv[2]
if (!clone) throw new Error('Usage: node scripts/fill-gaps.ts <tcgdex clone> [cache folder]')
const cache = process.argv[3] ?? fileURLToPath(new URL('../data/shops', import.meta.url))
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

// Corrections made by hand count here, because they also say which product a card is.
const store = buildStore(datasets, links, 'original', await loadCorrections(facts))
/** Cards with a rule box nearly never have a flavor text, whatever their other prints say. */
const described = store.cards.filter((card) => card.supertype === 'Pokémon' && !card.rules?.length)
const texts = new Map<string, Set<string>>()
for (const card of described) if (card.flavorText) texts.set(sameCard(card), (texts.get(sameCard(card)) ?? new Set()).add(plain(card.flavorText)))
for (const card of described) {
  const [text, another] = texts.get(sameCard(card)) ?? []
  if (!card.flavorText && text && !another && !OWN_TEXT.has(card.id)) facts[card.id] = { ...facts[card.id], flavorText: text }
}
const rarities = await tcgplayerRarities(cache)
for (const card of store.cards) {
  const rarity = RARITIES.get(rarities.get(store.links[card.id]?.tp ?? 0) ?? '')
  if (!card.rarity && rarity) facts[card.id] = { ...facts[card.id], rarity }
}

const lines = Object.entries(facts).map(([id, fact]) => `${JSON.stringify(id)}:${JSON.stringify(fact)}`)
await writeFile(new URL('../mapping/facts.json', import.meta.url), `{\n${lines.join(',\n')}\n}\n`)
console.log(`Filled gaps in ${lines.length} cards`)
