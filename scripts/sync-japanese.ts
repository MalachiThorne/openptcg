/**
 * Writes TCGdex's Japanese cards (MIT) to imported/ja/, one file per set, and counts what they lack.
 * Usage: node scripts/sync-japanese.ts <path to a clone of https://github.com/tcgdex/cards-database> [folder to keep the picture list in]
 * Safe to run again: files are rebuilt from scratch, so cards improve when TCGdex does.
 */
import { fileURLToPath } from 'node:url'
import type { CardSet, RawCard } from '../src/types.ts'
import { convertJapanese, evolves, fillFromPrints } from './convert.ts'
import { replaceFiles } from './folder.ts'
import { cached } from './shops.ts'
import { loadTcgdex, type DexSet } from './tcgdex.ts'

const HOST = 'https://assets.tcgdex.net'
/** Every picture TCGdex has, by language, series, set, and then card number, "logo" or "symbol". */
export type Pictures = Record<string, Record<string, Record<string, Record<string, unknown> | undefined> | undefined> | undefined>

/**
 * English and Japanese sets share codes, such as neo1 and SV3, so an app that keeps both would mix them up.
 * "_ja" keeps them apart. A dash goes, because everything before the dash of a card's ID is its set.
 */
export function japaneseId(theirs: string): string {
  if (!/^[A-Za-z0-9][A-Za-z0-9.+-]*$/.test(theirs)) throw new Error(`"${theirs}" is not a safe set ID`)
  return `${theirs.replaceAll('-', '')}_ja`
}

export function japaneseSet(dex: DexSet, pictures: Pictures): { set: CardSet; cards: RawCard[] } {
  const id = japaneseId(dex.id)
  const picture = (language: string, name: string) => (pictures[language]?.[dex.serie]?.[dex.id]?.[name] ? `${HOST}/${language}/${dex.serie}/${dex.id}/${name}` : undefined)
  const seen = new Set<string>()
  const cards = dex.cards.map((card) => {
    if (!/^[A-Za-z0-9]+$/.test(card.number)) throw new Error(`"${card.number}" in ${dex.id} is not a safe card number`)
    const converted = convertJapanese(card, id, picture('ja', card.number))
    if (seen.has(converted.id)) throw new Error(`Two cards would be ${converted.id}`)
    seen.add(converted.id)
    return converted
  })
  const symbol = picture('univ', 'symbol'), logo = picture('ja', 'logo')
  const set: CardSet = {
    id, name: dex.name, series: dex.serieName, printedTotal: dex.official || cards.length, total: cards.length, legalities: {},
    releaseDate: dex.releaseDate, updatedAt: `${dex.releaseDate} 00:00:00`, images: { ...(symbol && { symbol: `${symbol}.png` }), ...(logo && { logo: `${logo}.png` }) },
  }
  return { set, cards }
}

/**
 * TCGdex filled some old sets by translating the English cards with a machine: Venusaur became 金星, the planet Venus.
 * Real cards never use the polite forms です and ます, and those translations nearly always do, so a set is judged by that.
 */
export function machineTranslated(cards: RawCard[]): boolean {
  const texts = cards.flatMap((card) => [...(card.rules ?? []), ...(card.attacks ?? []).map((attack) => attack.text), ...(card.abilities ?? []).map((ability) => ability.text)]).filter((text) => text)
  return texts.filter((text) => /です|ます|ません|ました|ください/.test(text!)).length > texts.length / 2
}

/** One card per line, so that a review shows which cards changed. */
const fileText = (set: CardSet, cards: RawCard[]) => `{"source":"TCGdex","sets":[${JSON.stringify(set)}],"cards":{${JSON.stringify(set.id)}:[\n${cards.map((card) => JSON.stringify(card)).join(',\n')}\n]}}\n`

if (import.meta.main) {
  const clone = process.argv[2]
  if (!clone) throw new Error('Usage: node scripts/sync-japanese.ts <tcgdex clone> [cache folder]')
  const cache = process.argv[3] ?? fileURLToPath(new URL('../data/shops', import.meta.url))
  const [found, pictures] = await Promise.all([loadTcgdex(clone, 'ja'), cached<Pictures>(cache, 'tcgdex_pictures.json', `${HOST}/datas.json`)])
  const filled = found.filter((dex) => dex.cards.length).map((dex) => japaneseSet(dex, pictures))
  const translated = filled.filter(({ cards }) => machineTranslated(cards)), real = filled.filter((one) => !translated.includes(one))
  if (!real.length) throw new Error('TCGdex has no Japanese cards where they used to be')
  // After the translated sets are gone, so that no name or number comes from one.
  const complete = new Map(fillFromPrints(real.flatMap((one) => one.cards)).map((card) => [card.id, card]))
  const sets = real.map(({ set, cards }) => ({ set, cards: cards.map((card) => complete.get(card.id)!) }))
  await replaceFiles(new URL('../imported/ja/', import.meta.url), new Map(sets.map(({ set, cards }) => [`${set.id}.json`, fileText(set, cards)])))

  const cards = sets.flatMap((one) => one.cards), pokemon = cards.filter((card) => card.supertype === 'Pokémon')
  const without = (list: RawCard[], has: (card: RawCard) => unknown) => list.filter((card) => !has(card)).length
  console.log(`${cards.length} cards in ${sets.length} sets. ${found.length - filled.length} more sets have a name but no cards.\n`)
  if (translated.length) console.log(`- Left out, because a machine translated them from English: ${translated.map(({ set }) => set.id).join(', ')} (${translated.flatMap((one) => one.cards).length} cards)`)
  console.log(`- Without a picture: ${without(cards, (card) => card.images.small)}`)
  console.log(`- Without a rarity: ${without(cards, (card) => card.rarity)}`)
  console.log(`- Evolved Pokémon without the one they evolve from: ${without(pokemon.filter(evolves), (card) => card.evolvesFrom)}, and Pokémon without a Pokédex number: ${without(pokemon, (card) => card.nationalPokedexNumbers)}`)
  console.log(`- Pokémon without HP: ${without(pokemon, (card) => card.hp)} of ${pokemon.length}`)
  console.log(`- Pokémon without attacks: ${without(pokemon, (card) => card.attacks)}, and ${without(pokemon, (card) => card.attacks || card.abilities)} of them without an ability too`)
  const short = sets.filter(({ set }) => set.total < set.printedTotal!)
  console.log(`- Sets with fewer cards than printed: ${short.map(({ set }) => `${set.id} (${set.total} of ${set.printedTotal})`).join(', ') || 'none'}`)
}
