/**
 * Reads cards from TCGplayer's product list (through tcgcsv.com), for the few sets that TCGdex lacks or has without attacks.
 * The list is written by hand for shoppers, so an attack or text that we know from another print of the card is taken from there instead.
 */
import type { RawCard } from '../src/types.ts'
import { speciesName } from './convert.ts'
import type { ShopSet } from './sets.ts'
import { nameKey, numberKey, type ShopRow } from './shops.ts'
import type { DexCard, DexSet } from './tcgdex.ts'

const TYPES: Record<string, string> = { G: 'Grass', R: 'Fire', W: 'Water', L: 'Lightning', P: 'Psychic', F: 'Fighting', D: 'Darkness', M: 'Metal', Y: 'Fairy', N: 'Dragon', C: 'Colorless' }
/** What the cards we already have teach us: how names are spelled, which attacks exist, and Pokédex numbers. */
export type Known = { names: Map<string, string>; attacks: Map<string, string>; dex: Map<string, number[]> }

/** "Ho-Oh ex" and "Ho-Oh-EX" are different cards, which `nameKey` alone would not show. */
const spelling = (name: string) => `${nameKey(name)}${name.endsWith('-EX') ? '-EX' : ''}`

export function learnKnown(cards: Iterable<RawCard>): Known {
  const known: Known = { names: new Map(), attacks: new Map(), dex: new Map() }
  for (const card of cards) {
    known.names.set(spelling(card.name), card.name)
    for (const attack of card.attacks ?? []) known.attacks.set(nameKey(attack.name), attack.name)
    if (card.nationalPokedexNumbers?.length === 1) known.dex.set(speciesName(card.name), card.nationalPokedexNumbers)
  }
  return known
}

export const field = (row: ShopRow, name: string) => row.extendedData.find((data) => data.name === name)?.value

/** Plain text in the original's spelling. "[W] Energy" and "W Energy" become "Water Energy". */
function clean(html: string): string {
  return html.replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/[’‘]/g, "'").replace(/[“”]/g, '"').replace(/\bPoke(?=mon\b|dex\b|\s?Ball)/g, 'Poké')
    .replace(/\[([A-Z])\]/g, (all, letter: string) => TYPES[letter] ?? all)
    .replace(/\b([GRWLPFDMYN])(?= (?:Energy|Pokémon)\b)/g, (letter) => TYPES[letter]!)
    .replace(/\[(\d)\]/g, (_, count: string) => Array<string>(Number(count)).fill('Colorless').join(' ')).replace(/(?<=\w )This (?=Pokémon)/g, 'this ').replace(/\bsupporter card/g, 'Supporter card')
    .replace(/\s+/g, ' ').replace(/ ([.,)])/g, '$1').replace(/\( /g, '(')
    // The full stop goes inside the brackets of a whole sentence, and after those of a remark.
    .replace(/\(([a-z][^()]*)\.\)/g, '($1).').replace(/\(([A-Z][^()]*[^.])\)\./g, '($1.)').trim()
}

/** "[2G]", "[GG]" and "[C][C]" are costs. A digit counts Colorless, which the original lists last. */
function costOf(symbols: string): string[] {
  const letters = symbols.replace(/[[\]\s]/g, '')
  const typed = [...letters].flatMap((letter) => (TYPES[letter] && letter !== 'C' ? [TYPES[letter]] : []))
  const colorless = [...letters].reduce((n, c) => n + (c === 'C' ? 1 : /\d/.test(c) ? Number(c) : 0), 0)
  return [...typed, ...Array<string>(colorless).fill('Colorless')]
}

/** "[1G] Vine Whip (30) <br>Text", where the damage, the line break and the text may each be missing. */
export function attackOf(value: string, known: Known): NonNullable<DexCard['attacks']>[number] | undefined {
  const [, symbols, rest] = /^\s*((?:\[[A-Z\d]*\]\s*)+)(.*)$/s.exec(value) ?? []
  if (symbols === undefined || rest === undefined) return undefined
  const cost = costOf(symbols)
  const withDamage = /^([^<(]+?)\s*\((\d+[+x×-]?)\)\s*(.*)$/s.exec(rest)
  let name: string, damage = '', text = ''
  if (withDamage) [, name = '', damage = '', text = ''] = withDamage
  else if (/<br/i.test(rest)) [name = '', text = ''] = [rest.slice(0, rest.search(/<br/i)), rest.slice(rest.search(/<br/i))]
  else if (rest.includes(' - ')) [name = '', text = ''] = rest.split(/ - (.*)/s)
  else {
    // Nothing separates the name from the text, so look for an attack that is known from another card.
    const words = rest.split(' ')
    const length = words.findLastIndex((_, i) => known.attacks.has(nameKey(clean(words.slice(0, i + 1).join(' '))))) + 1
    if (length) [name, text] = [words.slice(0, length).join(' '), words.slice(length).join(' ')]
    else [name = '', text = ''] = rest.split(/\s(?=(?:This attack|Flip|Search|Draw|During|Discard|Heal|Your opponent)\b)(.*)/s)
    if (!text) return undefined
  }
  name = clean(name)
  return { cost, name: { en: known.attacks.get(nameKey(name)) ?? name }, damage: damage.replace('x', '×'), effect: { en: clean(text) } }
}

const POWER = /<strong>\s*(?:(Pokémon Power)\s*:|\[(Poké-(?:BODY|POWER))\]|(Ability)\s*[—:-])\s*(.*?)<\/strong>\s*(.*)$/is
/** Sentences that only repeat the general rules, which are added in one wording for every card. */
const GENERAL = /(?:\(?You (?:may|can) (?:only )?(?:play|attach)[^.]*?(?:Supporter|Item|Stadium|Tool)[^.]*(?:\.\)?|$))/g

const kindOf = (row: ShopRow) => {
  const type = field(row, 'Card Type') ?? ''
  if (/energy/i.test(type)) return 'Energy'
  return Number(field(row, 'HP') ?? 0) > 0 ? 'Pokemon' : 'Trainer'
}
/** Some are listed as just "Trainer". Their text then says whether they are a Supporter. */
const trainerType = (type: string, text: string) => /Supporter|Tool|Stadium|Item/.exec(type)?.[0] ?? (/Supporter card during your turn/.test(text) ? 'Supporter' : 'Item')
const sentence = (text: string) => (/[\w]$/.test(text) ? `${text}.` : text)

/** "Boss's Orders [Giovanni] (CLV)" is "Boss's Orders (Giovanni)", and "Lycanroc (#16 Non-Holo)" is "Lycanroc". */
export function nameOf(row: ShopRow, known: Known): string {
  const name = row.name.replace(/\s*\([^)]*\)/g, '').replace(/\[(.*?)\]/, '($1)').trim()
  return known.names.get(spelling(name)) ?? clean(name)
}

/** Weakness and resistance: "Fx2", "F-20", or a letter alone. */
function against(value: string | undefined, usual: string) {
  const [, letter, amount] = /^([A-Z])\s*(.*)$/.exec(value && value !== 'None' ? value.trim() : '') ?? []
  return letter && TYPES[letter] ? [{ type: TYPES[letter], value: (amount || usual).replace('x', '×') }] : undefined
}

export function readRow(row: ShopRow, number: string, known: Known): DexCard {
  const name = nameOf(row, known), category = kindOf(row), type = field(row, 'Card Type') ?? ''
  const note = (field(row, 'CardText') ?? '').replace(/<span[^>]*>.*?<\/span>/gis, '')
  if (category !== 'Pokemon') {
    const all = clean(note), text = all.replace(GENERAL, '').replace(/\s+/g, ' ').trim()
    const basic = category === 'Energy' && /basic/i.test(type)
    return { number, name, category, ...(category === 'Trainer' && { trainerType: trainerType(type, all) }), ...(category === 'Energy' && { energyType: basic ? 'Normal' : 'Special' }), ...(text && !basic && { effect: { en: sentence(text) } }), rarity: field(row, 'Rarity') }
  }
  const attacks = [1, 2, 3].flatMap((n) => { const value = field(row, `Attack ${n}`); return value ? [attackOf(value, known) ?? { name: {} }] : [] })
  const power = POWER.exec(note)
  const kind = power?.[1] ?? power?.[2]?.replace('BODY', 'Body').replace('POWER', 'Power') ?? 'Ability'
  const bare = speciesName(name).replace(/^.*'s /, '')
  return {
    number, name, category, hp: Number(field(row, 'HP')), types: [type === 'Dark' ? 'Darkness' : type], stage: field(row, 'Stage')?.replace(/^Stage /, 'Stage'),
    dexId: known.dex.get(bare), attacks: attacks.length ? attacks : undefined,
    abilities: power ? [{ type: kind, name: { en: clean(power[4]!) }, effect: { en: clean(power[5]!) } }] : undefined,
    weaknesses: against(field(row, 'Weakness'), '×2'), resistances: against(field(row, 'Resistance'), '-20'), retreat: Number(field(row, 'RetreatCost') ?? 0), rarity: field(row, 'Rarity'),
  }
}

/** Adds what TCGdex left out of a card, from the product TCGdex itself says the card is. Names must agree, and nothing that is there changes. */
export function complete(card: DexCard, product: number | undefined, rows: Map<number, ShopRow>, known: Known): DexCard {
  const row = rows.get(product ?? 0)
  if (!row || nameKey(nameOf(row, known)) !== nameKey(card.name)) return card
  const found = readRow(row, card.number, known)
  if (card.category === 'Pokemon') {
    if (!card.attacks?.length && !card.abilities?.length) return { ...card, attacks: found.attacks, abilities: found.abilities }
    // TCGdex sometimes has the attacks without what they cost, which would make them look free.
    const cost = (name = '') => found.attacks?.find((attack) => nameKey(attack.name.en ?? '') === nameKey(name))?.cost
    if (!card.attacks?.some((attack) => !attack.cost?.length && cost(attack.name.en)?.length)) return card
    return { ...card, attacks: card.attacks.map((attack) => (attack.cost?.length ? attack : { ...attack, cost: cost(attack.name.en) })) }
  }
  return card.effect?.en ? card : { ...card, effect: found.effect }
}

/** A set that TCGdex does not have. Every number from 1 up must be there exactly once, or the set is refused. */
export function readSet(set: ShopSet, rows: ShopRow[], known: Known): { dex: DexSet; products: Map<string, number> } {
  const products = new Map<string, number>()
  const cards = rows.flatMap((row) => {
    const number = set.number(row)
    if (number === undefined) return []
    if (products.has(number)) throw new Error(`${set.id}: TCGplayer lists number ${number} twice, as ${products.get(number)} and ${row.productId}`)
    products.set(number, row.productId)
    return [readRow(row, number, known)]
  }).sort((a, b) => Number(a.number) - Number(b.number))
  for (let n = 1; n <= set.cards; n++) if (!products.has(String(n))) throw new Error(`${set.id}: TCGplayer lacks number ${n}`)
  return { dex: { id: set.id, serie: '', serieName: set.series, name: set.name, releaseDate: set.releaseDate, official: set.cards, code: set.code, cards }, products }
}

export const productPicture = (id: number): { small: string; large: string } => ({ small: `https://tcgplayer-cdn.tcgplayer.com/product/${id}_200w.jpg`, large: `https://tcgplayer-cdn.tcgplayer.com/product/${id}_in_1000x1000.jpg` })
/** The number printed on a card that is only named in brackets, such as "Hoothoot (1)". */
export const numberInName = (row: ShopRow) => /\(#?(\d+)\b/.exec(row.name)?.[1]
export const printedNumber = (row: ShopRow) => { const number = field(row, 'Number'); return number && numberKey(number) }
