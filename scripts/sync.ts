/**
 * Finds English cards that TCGdex (MIT) has and we don't, and writes them to imported/, one file per set.
 * Usage: node scripts/sync.ts <path to a clone of https://github.com/tcgdex/cards-database>
 * Safe to run again: files are rebuilt from scratch, so cards improve when TCGdex does.
 */
import { mkdir, readdir, rm, writeFile } from 'node:fs/promises'
import { loadCards } from '../src/load.ts'
import type { CardSet, RawCard } from '../src/types.ts'
import { convertCard, learnPrints, learnSpecies } from './convert.ts'
import { KIT_SERIES, ourId, SET_FACTS, SKIP_TCGDEX } from './sets.ts'
import { nameKey, numberKey } from './shops.ts'
import { loadTcgdex, type DexCard, type DexSet } from './tcgdex.ts'

/** Expanded starts with the Black & White series. */
const EXPANDED_FROM = '2011/04/25'

/** Why a converted card is not good enough to serve, or undefined when it is. */
export function flaw(card: RawCard): string | undefined {
  if (card.supertype === 'Pokémon') {
    if (!card.hp) return 'no HP'
    if (!card.types?.length) return 'no type'
    if (!card.subtypes?.length) return 'no stage'
    if (!card.attacks?.length && !card.abilities?.length) return 'no attacks or abilities'
    if (card.attacks?.some((attack) => !attack.name) || card.abilities?.some((ability) => !ability.name || !ability.text)) return 'an attack or ability is incomplete'
    return undefined
  }
  const basic = card.supertype === 'Energy' && card.subtypes?.includes('Basic')
  return basic || card.rules?.length ? undefined : 'no text'
}

/** The set's cards that we have under no number and no name. A set we already have may number or spell some differently. */
export function missingCards(dex: DexSet, ours: RawCard[], linked: Set<string>): DexCard[] {
  if (ours.length >= dex.cards.length) return []
  const numbers = new Set(ours.map((card) => numberKey(card.number)))
  const unlinked = new Set(ours.filter((card) => !linked.has(card.id)).map((card) => nameKey(card.name)))
  return dex.cards.filter((card) => !numbers.has(numberKey(card.number)) && !unlinked.has(nameKey(card.name)))
}

if (import.meta.main) {
  const clone = process.argv[2]
  if (!clone) throw new Error('Usage: node scripts/sync.ts <tcgdex clone>')
  const { datasets, links } = await loadCards(['extra/'])
  const sets = new Map(datasets.flatMap((data) => data.sets).map((set) => [set.id, set]))
  const cards = new Map(datasets.flatMap((data) => Object.entries(data.cards).flatMap(([setId, list]) => list.map((card) => [card.id, { setId, card }] as const))))
  const all = [...cards.values()].map(({ card }) => card)
  const species = learnSpecies(all), prints = learnPrints(all)
  const byImage = new Map([...cards].flatMap(([id, { setId }]) => (links[id]?.img ? [[links[id].img, setId] as const] : [])))
  const linked = new Set([...cards.keys()].filter((id) => links[id]?.img))

  const folder = new URL('../imported/', import.meta.url)
  await mkdir(folder, { recursive: true })
  for (const name of await readdir(folder)) if (name.endsWith('.json')) await rm(new URL(name, folder))
  let added = 0
  for (const dex of await loadTcgdex(clone)) {
    if (SKIP_TCGDEX[dex.id]) continue
    const counts = new Map<string, number>()
    for (const card of dex.cards) { const id = byImage.get(`${dex.serie}/${dex.id}/${card.number}`); if (id) counts.set(id, (counts.get(id) ?? 0) + 1) }
    // Celebrations and its Classic Collection share a series, so the set most cards landed in is the match.
    const setId = [...counts].sort((a, b) => b[1] - a[1])[0]?.[0] ?? ourId(dex.id)
    const known = sets.get(setId)
    const wanted = known ? missingCards(dex, all.filter((card) => cards.get(card.id)!.setId === setId), linked) : dex.cards
    if (!wanted.length) continue
    const converted = wanted.map((card) => convertCard(card, dex, setId, species, prints))
    const good = converted.filter((card) => !flaw(card)), bad = converted.filter(flaw)
    const reasons = [...new Set(bad.map(flaw))].join(', ')
    if (!known && dex.cards.length < dex.official) { console.log(`- **${dex.name}** (\`${dex.id}\`): left out. TCGdex has only ${dex.cards.length} of ${dex.official} cards.`); continue }
    // A new set with many holes is worse than none: apps would show it as complete.
    if (!known && bad.length > converted.length * 0.1) { console.log(`- **${dex.name}** (\`${dex.id}\`): left out. ${bad.length} of ${converted.length} cards are incomplete in TCGdex (${reasons}).`); continue }
    const facts = SET_FACTS[setId] ?? {}, kit = /^(\w+) trainer kit \((.+)\)$/i.exec(dex.name)
    const legalities = { unlimited: 'Legal', ...(facts.tournament !== false && dex.releaseDate >= EXPANDED_FROM && { expanded: 'Legal' }) }
    for (const card of good) card.legalities = known?.legalities ?? legalities
    const image = `https://assets.tcgdex.net/en/${dex.serie}/${dex.id}`
    const set: CardSet = {
      id: setId, name: kit ? `${kit[1]} Trainer Kit ${kit[2]}` : facts.name ?? dex.name, series: (kit && KIT_SERIES[kit[1]!]) ?? facts.series ?? dex.serieName, printedTotal: dex.official || good.length, total: good.length, legalities, ptcgoCode: dex.code,
      releaseDate: dex.releaseDate, updatedAt: `${dex.releaseDate} 00:00:00`, images: { symbol: `${image}/symbol.png`, logo: `${image}/logo.png` },
    }
    await writeFile(new URL(`${setId}.json`, folder), `${JSON.stringify({ sets: known ? [] : [set], cards: { [setId]: good } }, null, 1)}\n`)
    added += good.length
    console.log(`- **${known?.name ?? set.name}** (\`${setId}\`): ${good.length} cards${known ? ' added' : ', a new set'}.${bad.length ? ` Left out ${bad.map((card) => card.number).join(', ')} (${reasons}).` : ''}`)
  }
  console.log(`\n${added} cards come from TCGdex.`)
}
