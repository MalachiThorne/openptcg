/** Converts TCGdex cards (MIT) into this API's card format. */
import type { DexCard, DexSet } from './tcgdex.ts'
import type { RawCard } from '../src/types.ts'

/** The letters that stand for the energy types in card texts. */
export const SYMBOLS: Record<string, string> = { G: 'Grass', R: 'Fire', W: 'Water', L: 'Lightning', P: 'Psychic', F: 'Fighting', D: 'Darkness', M: 'Metal', Y: 'Fairy', N: 'Dragon', C: 'Colorless' }
const STAGES: Record<string, string> = { Basic: 'Basic', Stage1: 'Stage 1', Stage2: 'Stage 2', BREAK: 'BREAK', VMAX: 'VMAX', VSTAR: 'VSTAR', MEGA: 'MEGA' }
const RULES: [RegExp, string][] = [
  [/^Mega .* ex$/, 'Mega Evolution ex Rule: When your Mega Evolution Pokémon ex is Knocked Out, your opponent takes 3 Prize cards.'],
  [/ V$/, 'V rule: When your Pokémon V is Knocked Out, your opponent takes 2 Prize cards.'],
  [/ ex$/, 'Pokémon ex rule: When your Pokémon ex is Knocked Out, your opponent takes 2 Prize cards.'],
]
const TRAINER_RULES: Record<string, string> = {
  Item: 'You may play any number of Item cards during your turn.',
  Supporter: 'You may play only 1 Supporter card during your turn.',
  Stadium: 'You may play only 1 Stadium card during your turn. Put it next to the Active Spot, and discard it if another Stadium comes into play. A Stadium with the same name can\'t be played.',
  Tool: 'You may attach any number of Pokémon Tools to your Pokémon during your turn. You may attach only 1 Pokémon Tool to each Pokémon, and it stays attached.',
}

const spell = (text: string) => text.replace(/<[^>]+>/g, '').replace(/[’‘]/g, "'").replace(/\{([A-Z])\}/g, (all, letter: string) => SYMBOLS[letter] ?? all).replace(/\s+/g, ' ').trim()

const titleCase = (text: string) => text.replace(/\b[a-z]/g, (c) => c.toUpperCase())

/** Evolution facts by species, learned from cards already in the base data. They fill gaps in TCGdex. */
export type Species = Map<string, { stage: string; evolvesFrom?: string }>
/** The same card printed in another set. It has the rules and labels that TCGdex leaves out, such as Tera. */
export type Prints = Map<string, RawCard>
const printKey = (card: RawCard) => (card.supertype === 'Pokémon' ? JSON.stringify([card.name, card.hp, card.attacks?.map((a) => [a.name, a.damage ?? ''])]) : card.name)
export const learnPrints = (cards: Iterable<RawCard>): Prints => new Map([...cards].map((card) => [printKey(card), card]))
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
  return [stage, mega && 'MEGA', card.name.endsWith(' ex') && 'ex', card.name.endsWith(' V') && 'V'].filter((s): s is string => Boolean(s))
}

/** The original lists the plain energies of the Scarlet & Violet and Mega Evolution series as "Basic Fire Energy". */
const cardName = (card: DexCard, set: DexSet) => (card.category === 'Energy' && card.energyType !== 'Special' && /^(sv|me)$/.test(set.serie) && !card.name.startsWith('Basic ') ? `Basic ${card.name}` : card.name).replace(/[’‘]/g, "'")
const times = (value: string) => value.replace(/^x/i, '×')

export function convertCard(card: DexCard, set: DexSet, setId: string, species: Species, prints: Prints = new Map()): RawCard {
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
    id: `${setId}-${number}`, name: cardName(card, set),
    supertype: pokemon ? 'Pokémon' : card.category ?? 'Trainer',
    subtypes: subtypes(card, stage),
    hp: pokemon && card.hp !== undefined ? String(card.hp) : undefined,
    types: pokemon ? card.types : undefined,
    evolvesFrom: pokemon ? evolvesFrom : undefined,
    rules: rules.length ? rules : undefined,
    abilities: card.abilities?.map((a) => ({ name: a.name.en ?? '', text: spell(a.effect.en ?? ''), type: a.type.replace('Pokemon', 'Pokémon') })),
    attacks: card.attacks?.map((a) => ({ name: a.name.en ?? '', cost: a.cost ?? [], convertedEnergyCost: a.cost?.length ?? 0, damage: String(a.damage ?? ''), text: spell(a.effect?.en ?? '') })),
    weaknesses: card.weaknesses?.map((w) => ({ type: w.type, value: times(w.value ?? '×2') })),
    resistances: card.resistances?.map((r) => ({ type: r.type, value: r.value ?? '-30' })),
    retreatCost: retreat ? Array<string>(retreat).fill('Colorless') : undefined,
    convertedRetreatCost: retreat || undefined,
    number, artist: card.illustrator, rarity: card.rarity && card.rarity !== 'None' ? titleCase(card.rarity) : undefined,
    flavorText: card.description?.en, nationalPokedexNumbers: pokemon ? card.dexId : undefined,
    legalities: { unlimited: 'Legal' }, regulationMark: card.regulationMark,
    images: { small: `${image}/low.png`, large: `${image}/high.png` },
  }
  const converted = Object.fromEntries(Object.entries(out).filter(([, v]) => v !== undefined && !(Array.isArray(v) && v.length === 0))) as RawCard
  const print = prints.get(printKey(converted))
  if (!print) return converted
  const { evolvesTo, weaknesses, resistances, nationalPokedexNumbers, types } = print
  const known = { types, evolvesFrom: print.evolvesFrom, evolvesTo, rules: print.rules, weaknesses, resistances, nationalPokedexNumbers, ...converted, subtypes: print.subtypes ?? converted.subtypes, ...(pokemon && print.rules && { rules: print.rules }) }
  return Object.fromEntries(Object.entries(known).filter(([, v]) => v !== undefined)) as RawCard
}
