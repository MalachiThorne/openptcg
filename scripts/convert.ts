/** Converts TCGdex cards (MIT) into this API's card format. */
import type { DexCard, DexSet, Language } from './tcgdex.ts'
import { ORDER } from '../src/store.ts'
import type { RawCard } from '../src/types.ts'

/** The letters that stand for the energy types in card texts. */
export const SYMBOLS: Record<string, string> = { G: 'Grass', R: 'Fire', W: 'Water', L: 'Lightning', P: 'Psychic', F: 'Fighting', D: 'Darkness', M: 'Metal', Y: 'Fairy', N: 'Dragon', C: 'Colorless' }
const STAGES: Record<string, string> = { Basic: 'Basic', Stage1: 'Stage 1', Stage2: 'Stage 2', BREAK: 'BREAK', VMAX: 'VMAX', VSTAR: 'VSTAR', MEGA: 'MEGA', Baby: 'Baby', 'LEVEL-UP': 'Level-Up' }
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

/** How the cards of a language are read. `weakness` and `resistance` are used where TCGdex gives no value. */
type Style = { language: Language; clean: (text: string) => string; weakness: string; resistance: string }
const ENGLISH: Style = { language: 'en', clean: spell, weakness: '×2', resistance: '-30' }
/** What TCGdex's Japanese texts use most for energy, such as [炎]. Some cards have {R} or [R] instead. */
const KANJI: Record<string, string> = { G: '草', R: '炎', W: '水', L: '雷', P: '超', F: '闘', D: '悪', M: '鋼', Y: '妖', N: '竜', C: '無' }
const HTML: Record<string, string> = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"' }
const unweb = (text: string) => text.replace(/&(?:amp|lt|gt|quot);/g, (code) => HTML[code]!).replace(/\{([A-Z])\}|\[([A-Z])\]/g, (all, curly?: string, square?: string) => { const sign = KANJI[curly ?? square ?? '']; return sign ? `[${sign}]` : all })
/** Apart from leftovers of the websites it came from, the text stays as it is, and nothing is assumed. */
const JAPANESE: Style = { language: 'ja', clean: unweb, weakness: '', resistance: '' }

/** TCGdex has a "j" and a few "None" among the marks. */
const mark = (text = '') => /^[a-z]$/i.exec(text)?.[0].toUpperCase()

/** Everything that is read the same way in every language. */
function shared(card: DexCard, { language, clean, weakness, resistance }: Style): Partial<RawCard> {
  const pokemon = card.category === 'Pokemon'
  const retreat = pokemon ? card.retreat ?? 0 : 0
  return {
    name: card.name, supertype: pokemon ? 'Pokémon' : card.category ?? 'Trainer', number: card.number.replace(/^0+(?=\d)/, ''),
    hp: pokemon && card.hp !== undefined ? String(card.hp) : undefined,
    types: pokemon ? card.types : undefined,
    evolvesFrom: pokemon ? card.evolveFrom?.[language] : undefined,
    abilities: card.abilities?.map((a) => ({ name: a.name[language] ?? '', text: clean(a.effect?.[language] ?? ''), type: (a.type ?? '').replace(/^Poke/, 'Poké') })),
    attacks: card.attacks?.map((a) => ({ name: a.name[language] ?? '', cost: a.cost ?? [], convertedEnergyCost: a.cost?.length ?? 0, damage: String(a.damage ?? ''), text: clean(a.effect?.[language] ?? '') })),
    weaknesses: card.weaknesses?.map((w) => ({ type: w.type, value: times(w.value ?? weakness) })),
    resistances: card.resistances?.map((r) => ({ type: r.type, value: r.value ?? resistance })),
    retreatCost: retreat ? Array<string>(retreat).fill('Colorless') : undefined,
    convertedRetreatCost: retreat || undefined,
    artist: card.illustrator, rarity: card.rarity && card.rarity !== 'None' ? titleCase(card.rarity) : undefined,
    flavorText: card.description?.[language], nationalPokedexNumbers: pokemon ? card.dexId?.filter(Number.isInteger) : undefined, regulationMark: mark(card.regulationMark),
  }
}

/** The fields in the usual order, without the empty ones. */
const tidy = (card: Partial<RawCard>) => Object.fromEntries(ORDER.flatMap((key) => {
  const value = key === 'set' ? undefined : card[key]
  return value === undefined || value === '' || (Array.isArray(value) && value.length === 0) ? [] : [[key, value]]
})) as RawCard

export function convertCard(card: DexCard, set: DexSet, setId: string, species: Species, prints: Prints = new Map()): RawCard {
  const facts = species.get(speciesName(card.name))
  const evolvesFrom = card.evolveFrom?.en ?? facts?.evolvesFrom
  const stage = card.stage === 'Basic' && evolvesFrom ? facts?.stage ?? 'Stage 1' : STAGES[card.stage ?? '']
  const pokemon = card.category === 'Pokemon'
  const effect = card.effect?.en ? [spell(card.effect.en)] : []
  const rules = pokemon ? RULES.filter(([name]) => name.test(card.name)).slice(0, 1).map(([, rule]) => rule) : [...effect, ...[TRAINER_RULES[card.trainerType ?? '']].filter((r): r is string => Boolean(r))]
  const image = `https://assets.tcgdex.net/en/${set.serie}/${set.id}/${card.number}`
  const base = shared(card, ENGLISH)
  const converted = tidy({
    ...base, id: `${setId}-${base.number}`, name: cardName(card, set), subtypes: subtypes(card, stage), evolvesFrom: pokemon ? evolvesFrom : undefined, rules,
    legalities: { unlimited: 'Legal' }, images: { small: `${image}/low.png`, large: `${image}/high.png` },
  })
  const print = prints.get(printKey(converted))
  if (!print) return converted
  const { evolvesTo, weaknesses, resistances, nationalPokedexNumbers, types } = print
  const known = { types, evolvesFrom: print.evolvesFrom, evolvesTo, rules: print.rules, weaknesses, resistances, nationalPokedexNumbers, ...converted, subtypes: print.subtypes ?? converted.subtypes, ...(pokemon && print.rules && { rules: print.rules }) }
  return Object.fromEntries(Object.entries(known).filter(([, v]) => v !== undefined)) as RawCard
}

/** TCGdex has a few Japanese abilities among the attacks, after an "attack" with this name. It is the Japanese word for "Ability". */
const ABILITY = '特性'
const SUFFIXES: Record<string, string[]> = { ex: ['ex'], EX: ['EX'], GX: ['GX'], 'TAG TEAM-GX': ['TAG TEAM', 'GX'], V: ['V'], Legend: ['LEGEND'] }
/** What is printed at the end of a name. TCGdex often leaves this out, and says "EX" for some "ex" cards and VMAX for some VSTAR ones. Old Unown have a letter too, so V needs a regulation mark. */
function printedLabel(card: DexCard): string | undefined {
  const label = /(?<![A-Za-z])(?:ex|EX|GX|VMAX|VSTAR|V)$/.exec(card.name)?.[0]
  return label === 'V' && !card.regulationMark ? undefined : label
}

function japaneseSubtypes(card: DexCard): string[] {
  if (card.category === 'Pokemon') {
    const label = printedLabel(card)
    if (label === 'VMAX' || label === 'VSTAR') return [label]
    const suffix = card.suffix === 'TAG TEAM-GX' ? card.suffix : label ?? card.suffix
    return [STAGES[card.stage ?? ''] ?? [], SUFFIXES[suffix ?? ''] ?? []].flat()
  }
  if (card.category === 'Energy' && !card.energyType) return []
  return subtypes(card, undefined)
}

/** Only what TCGdex knows: no rules, stages or labels are filled in from English cards. `image` is the address of the picture, if there is one. */
export function convertJapanese(card: DexCard, setId: string, image?: string): RawCard {
  const marker = card.attacks?.findIndex((attack) => attack.name.ja === ABILITY && !attack.cost) ?? -1
  const listed = card.abilities?.filter((ability) => ability.name.ja) ?? []
  const base = shared(marker < 0 ? { ...card, abilities: listed } : {
    ...card, attacks: card.attacks!.slice(0, marker),
    abilities: [...listed, ...card.attacks!.slice(marker + 1).map(({ name, effect }) => ({ type: 'Ability', name, effect }))],
  }, JAPANESE)
  // Wide signs and the letter x, which would keep "120+", "20×" and "-30" from being found.
  const plain = (value = '') => value.normalize('NFKC').replace(/[−₋]/g, '-').replace(/x$/, '×')
  return tidy({
    ...base, id: `${setId}-${base.number}`, subtypes: japaneseSubtypes(card), rules: card.effect?.ja && !/^(?:&copy;|©)/.test(card.effect.ja) ? [unweb(card.effect.ja)] : [],
    // "nullV" on a few VSTAR cards.
    evolvesFrom: base.evolvesFrom?.startsWith('null') ? undefined : base.evolvesFrom,
    attacks: base.attacks?.map((attack) => ({ ...attack, name: unweb(attack.name), damage: plain(attack.damage) })),
    abilities: base.abilities?.map((ability) => ({ ...ability, name: unweb(ability.name) })),
    resistances: base.resistances?.map((resistance) => ({ ...resistance, value: plain(resistance.value) })).filter((resistance) => resistance.value),
    images: image ? { small: `${image}/low.png`, large: `${image}/high.png` } : {},
  })
}

/** Whether the card evolves from another Pokémon. A Basic print never does, such as the Prism Star Lunala, even when others of its name do. */
export const evolves = (card: RawCard): boolean => card.subtypes?.some((subtype) => /^(?:Stage [12]|BREAK|MEGA|VMAX|VSTAR)$/.test(subtype)) ?? false
/** Each series has its own fossil cards, so the one that another print evolves from may be from another series. */
const FOSSIL = /化石|コハク/

/** Fills what a Pokémon evolves from, and its Pokédex number, from cards with exactly the same name. Only when all of them agree, and never over a value that is there. */
export function fillFromPrints(cards: RawCard[]): RawCard[] {
  /** The one value that every print of a name has, or undefined. */
  const agreed = <T>(pick: (card: RawCard) => T | undefined) => {
    const found = new Map<string, Map<string, T>>()
    for (const card of cards) {
      const value = card.supertype === 'Pokémon' ? pick(card) : undefined
      if (value === undefined) continue
      found.set(card.name, (found.get(card.name) ?? new Map<string, T>()).set(JSON.stringify(value), value))
    }
    return (card: RawCard) => { const values = [...found.get(card.name)?.values() ?? []]; return values.length === 1 ? values[0] : undefined }
  }
  const from = agreed((card) => card.evolvesFrom), numbers = agreed((card) => card.nationalPokedexNumbers)
  return cards.map((card) => {
    if (card.supertype !== 'Pokémon') return card
    const source = evolves(card) ? from(card) : undefined
    return tidy({ ...card, evolvesFrom: card.evolvesFrom ?? (source && !FOSSIL.test(source) ? source : undefined), nationalPokedexNumbers: card.nationalPokedexNumbers ?? numbers(card) })
  })
}
