/**
 * Adds a set the base data does not have, converted from TCGdex (MIT) into this API's card format.
 * Usage: node scripts/import-tcgdex.ts <path to tcgdex clone> <tcgdex set id> <our set id> [--only=1,2,3]
 * Writes extra/<our set id>.json, which the server loads on its next start.
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { loadTcgdex, type DexCard, type DexSet } from './tcgdex.ts'
import { link } from './links.ts'
import type { CardSet, PriceLink, RawCard } from '../src/types.ts'

const SYMBOLS: Record<string, string> = { G: 'Grass', R: 'Fire', W: 'Water', L: 'Lightning', P: 'Psychic', F: 'Fighting', D: 'Darkness', M: 'Metal', Y: 'Fairy', N: 'Dragon', C: 'Colorless' }
const STAGES: Record<string, string> = { Basic: 'Basic', Stage1: 'Stage 1', Stage2: 'Stage 2', BREAK: 'BREAK', VMAX: 'VMAX', VSTAR: 'VSTAR', MEGA: 'MEGA' }
const RULES: [RegExp, string][] = [
  [/^Mega .* ex$/, 'Mega Evolution ex Rule: When your Mega Evolution Pokémon ex is Knocked Out, your opponent takes 3 Prize cards.'],
  [/ ex$/, 'Pokémon ex rule: When your Pokémon ex is Knocked Out, your opponent takes 2 Prize cards.'],
]
const TRAINER_RULES: Record<string, string> = {
  Item: 'You may play any number of Item cards during your turn.',
  Supporter: 'You may play only 1 Supporter card during your turn.',
  Stadium: 'You may play only 1 Stadium card during your turn. Put it next to the Active Spot, and discard it if another Stadium comes into play. A Stadium with the same name can\'t be played.',
  Tool: 'You may attach any number of Pokémon Tools to your Pokémon during your turn. You may attach only 1 Pokémon Tool to each Pokémon, and it stays attached.',
}

const spell = (text: string) => text.replace(/<[^>]+>/g, '').replace(/\{([A-Z])\}/g, (all, letter: string) => SYMBOLS[letter] ?? all).replace(/\s+/g, ' ').trim()

const titleCase = (text: string) => text.replace(/\b[a-z]/g, (c) => c.toUpperCase())

/** Evolution facts by species, learned from cards already in the base data. They fill gaps in TCGdex. */
export type Species = Map<string, { stage: string; evolvesFrom?: string }>
export const speciesName = (name: string) => name.replace(/^Mega (?=.* ex$)/, '').replace(/ ex$/, '').replace(/ [XY]$/, '')
export function learnSpecies(cards: Iterable<RawCard>): Species {
  const species: Species = new Map()
  for (const card of cards) {
    const stage = card.subtypes?.find((s) => s === 'Basic' || s === 'Stage 1' || s === 'Stage 2')
    if (card.supertype === 'Pokémon' && stage) species.set(speciesName(card.name), { stage, evolvesFrom: card.evolvesFrom })
  }
  return species
}

function subtypes(card: DexCard, stage: string | undefined): string[] {
  if (card.category === 'Trainer') return card.trainerType ? [card.trainerType === 'Tool' ? 'Pokémon Tool' : card.trainerType] : []
  if (card.category === 'Energy') return [card.energyType === 'Special' ? 'Special' : 'Basic']
  const mega = card.name.startsWith('Mega ') && card.name.endsWith(' ex')
  return [stage, mega && 'MEGA', card.name.endsWith(' ex') && 'ex'].filter((s): s is string => Boolean(s))
}

export function convertCard(card: DexCard, set: DexSet, setId: string, species: Species): RawCard {
  const facts = species.get(speciesName(card.name))
  const evolvesFrom = card.evolveFrom?.en ?? facts?.evolvesFrom
  const stage = card.stage === 'Basic' && evolvesFrom ? facts?.stage ?? 'Stage 1' : STAGES[card.stage ?? '']
  const number = card.number.replace(/^0+(?=\d)/, '')
  const pokemon = card.category === 'Pokemon'
  const effect = card.effect?.en ? [spell(card.effect.en)] : []
  const rules = pokemon ? RULES.filter(([name]) => name.test(card.name)).slice(0, 1).map(([, rule]) => rule) : [...effect, ...[TRAINER_RULES[card.trainerType ?? '']].filter((r): r is string => Boolean(r))]
  const image = `https://assets.tcgdex.net/en/${set.serie}/${set.id}/${card.number}`
  const retreat = pokemon ? card.retreat ?? 0 : 0
  const out: RawCard = {
    id: `${setId}-${number}`, name: card.name,
    supertype: pokemon ? 'Pokémon' : card.category ?? 'Trainer',
    subtypes: subtypes(card, stage),
    hp: pokemon && card.hp !== undefined ? String(card.hp) : undefined,
    types: pokemon ? card.types : undefined,
    evolvesFrom: pokemon ? evolvesFrom : undefined,
    rules: rules.length ? rules : undefined,
    abilities: card.abilities?.map((a) => ({ name: a.name.en ?? '', text: spell(a.effect.en ?? ''), type: a.type.replace('Pokemon', 'Pokémon') })),
    attacks: card.attacks?.map((a) => ({ name: a.name.en ?? '', cost: a.cost ?? [], convertedEnergyCost: a.cost?.length ?? 0, damage: String(a.damage ?? ''), text: spell(a.effect?.en ?? '') })),
    weaknesses: card.weaknesses?.map((w) => ({ type: w.type, value: w.value ?? '×2' })),
    resistances: card.resistances?.map((r) => ({ type: r.type, value: r.value ?? '-30' })),
    retreatCost: retreat ? Array<string>(retreat).fill('Colorless') : undefined,
    convertedRetreatCost: retreat || undefined,
    number, artist: card.illustrator, rarity: card.rarity && card.rarity !== 'None' ? titleCase(card.rarity) : undefined,
    flavorText: card.description?.en, nationalPokedexNumbers: pokemon ? card.dexId : undefined,
    legalities: { unlimited: 'Legal' }, regulationMark: card.regulationMark,
    images: { small: `${image}/low.png`, large: `${image}/high.png` },
  }
  return Object.fromEntries(Object.entries(out).filter(([, v]) => v !== undefined && !(Array.isArray(v) && v.length === 0))) as RawCard
}

if (import.meta.main) {
  const [clone, dexId, setId] = process.argv.slice(2)
  if (!clone || !dexId || !setId) throw new Error('Usage: node scripts/import-tcgdex.ts <tcgdex clone> <tcgdex set id> <our set id> [--only=1,2,3]')
  const only = process.argv.find((a) => a.startsWith('--only='))?.slice(7).split(',')
  const [source] = await loadTcgdex(clone, dexId)
  if (!source) throw new Error(`TCGdex has no set "${dexId}"`)
  const base = JSON.parse(await readFile(new URL('../data/base.json', import.meta.url), 'utf8')) as { sets: CardSet[]; cards: Record<string, RawCard[]> }
  const species = learnSpecies(base.sets.flatMap((set) => base.cards[set.id] ?? []))
  const known = base.sets.find((set) => set.id === setId)
  const chosen = source.cards.filter((card) => !only || only.includes(card.number.replace(/^0+(?=\d)/, '')))
  const cards = chosen.map((card) => convertCard(card, source, setId, species))
  if (known) for (const card of cards) card.legalities = known.legalities
  const image = `https://assets.tcgdex.net/en/${source.serie}/${source.id}`
  const set: CardSet = known ?? {
    id: setId, name: source.name, series: source.serieName, printedTotal: source.official, total: cards.length,
    legalities: { unlimited: 'Legal' }, ptcgoCode: source.code, releaseDate: source.releaseDate,
    updatedAt: `${source.releaseDate} 00:00:00`, images: { symbol: `${image}/symbol.png`, logo: `${image}/logo.png` },
  }
  const links: Record<string, PriceLink> = {}
  for (const [i, card] of cards.entries()) links[card.id] = link(chosen[i]!, source)
  await mkdir(new URL('../extra/', import.meta.url), { recursive: true })
  await writeFile(new URL(`../extra/${setId}.json`, import.meta.url), `${JSON.stringify({ sets: known ? [] : [set], cards: { [setId]: cards }, links }, null, 1)}\n`)
  console.log(`Wrote ${cards.length} cards to extra/${setId}.json. Set the Expanded legality by hand; Standard follows from the regulation mark.`)
}
