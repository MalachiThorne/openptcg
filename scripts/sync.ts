/**
 * Finds English cards that TCGdex (MIT) has and we don't, and writes them to imported/, one file per set.
 * A few sets that TCGdex lacks, or has without attacks, are read from TCGplayer's product list instead. Their files say so under "source".
 * Usage: node scripts/sync.ts <path to a clone of https://github.com/tcgdex/cards-database> [folder to keep the shops' lists in]
 * Safe to run again: files are rebuilt from scratch, so cards improve when TCGdex does.
 */
import { mkdir, readdir, rm, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { loadCards } from '../src/load.ts'
import type { CardSet, PriceLink, RawCard } from '../src/types.ts'
import { convertCard, learnPrints, learnSpecies } from './convert.ts'
import { link } from './links.ts'
import { KIT_SERIES, MISSING, OFFICIAL, ourId, SET_FACTS, SHOP_SETS, SKIP_TCGDEX } from './sets.ts'
import { nameKey, numberKey, tcgplayerGroup } from './shops.ts'
import { loadTcgdex, type DexCard, type DexSet } from './tcgdex.ts'
import { complete, learnKnown, productPicture, readRow, readSet } from './tcgplayer.ts'

/** Trainer kits whose cards TCGdex lists with their TCGplayer product, but partly without attacks. */
const FILL_FROM_SHOP = /^tk-/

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
  if (!clone) throw new Error('Usage: node scripts/sync.ts <tcgdex clone> [cache folder]')
  const cache = process.argv[3] ?? fileURLToPath(new URL('../data/shops', import.meta.url))
  const { datasets, links } = await loadCards(['extra/'])
  const sets = new Map(datasets.flatMap((data) => data.sets).map((set) => [set.id, set]))
  const cards = new Map(datasets.flatMap((data) => Object.entries(data.cards).flatMap(([setId, list]) => list.map((card) => [card.id, { setId, card }] as const))))
  const all = [...cards.values()].map(({ card }) => card)
  const species = learnSpecies(all), prints = learnPrints(all), facts = learnKnown(all)
  const byImage = new Map([...cards].flatMap(([id, { setId }]) => (links[id]?.img ? [[links[id].img, setId] as const] : [])))
  const linked = new Set([...cards.keys()].filter((id) => links[id]?.img))

  /** Nothing is written until every set is ready, so a run that fails halfway leaves imported/ as it was. */
  const files = new Map<string, string>()
  let added = 0
  const save = (setId: string, file: { source: string; sets: CardSet[]; cards: Record<string, RawCard[]>; links?: Record<string, PriceLink> }) => {
    files.set(`${setId}.json`, `${JSON.stringify(file, null, 1)}\n`)
    added += file.cards[setId]!.length
  }
  for (const dex of await loadTcgdex(clone)) {
    if (SKIP_TCGDEX[dex.id]) continue
    const counts = new Map<string, number>()
    for (const card of dex.cards) { const id = byImage.get(`${dex.serie}/${dex.id}/${card.number}`); if (id) counts.set(id, (counts.get(id) ?? 0) + 1) }
    // Celebrations and its Classic Collection share a series, so the set most cards landed in is the match.
    const setId = [...counts].sort((a, b) => b[1] - a[1])[0]?.[0] ?? ourId(dex.id)
    const known = sets.get(setId)
    const official = OFFICIAL[dex.id] ?? dex.official
    let source = 'TCGdex'
    if (!known && dex.group && FILL_FROM_SHOP.test(dex.id)) {
      const rows = (await tcgplayerGroup(cache, dex.group)).filter((row) => row.extendedData.some((data) => data.name === 'Number'))
      const byId = new Map(rows.map((row) => [row.productId, row]))
      // Only one kit is short of cards. Its group holds both halves, so the missing numbers are picked by product.
      for (const [number, product] of Object.entries(MISSING[dex.id] ?? {})) if (!dex.cards.some((card) => card.number === number)) dex.cards.push({ ...readRow(byId.get(product)!, number, facts), thirdParty: { tcgplayer: product } })
      const filled = dex.cards.map((card) => complete(card, link(card, dex).tp ?? MISSING[dex.id]?.[card.number], byId, facts))
      if (filled.some((card, i) => card !== dex.cards[i])) source = 'TCGdex, with attacks and text from TCGplayer'
      dex.cards = filled
    }
    const wanted = known ? missingCards(dex, all.filter((card) => cards.get(card.id)!.setId === setId), linked) : dex.cards
    if (!wanted.length) continue
    const converted = wanted.map((card) => convertCard(card, dex, setId, species, prints))
    const good = converted.filter((card) => !flaw(card)), bad = converted.filter(flaw)
    const reasons = [...new Set(bad.map(flaw))].join(', ')
    if (!known && dex.cards.length < official) { console.log(`- **${dex.name}** (\`${dex.id}\`): left out. TCGdex has only ${dex.cards.length} of ${official} cards.`); continue }
    // A new set with many holes is worse than none: apps would show it as complete.
    if (!known && bad.length > converted.length * 0.1) { console.log(`- **${dex.name}** (\`${dex.id}\`): left out. ${bad.length} of ${converted.length} cards are incomplete in TCGdex (${reasons}).`); continue }
    const named = SET_FACTS[setId] ?? {}, kit = /^(\w+) trainer kit \((.+)\)$/i.exec(dex.name)
    const legalities = { unlimited: 'Legal', ...(named.tournament !== false && dex.releaseDate >= EXPANDED_FROM && { expanded: 'Legal' }) }
    for (const card of good) card.legalities = known?.legalities ?? legalities
    const image = `https://assets.tcgdex.net/en/${dex.serie}/${dex.id}`
    const set: CardSet = {
      id: setId, name: kit ? `${kit[1]} Trainer Kit ${kit[2]}` : named.name ?? dex.name, series: (kit && KIT_SERIES[kit[1]!]) ?? named.series ?? dex.serieName, printedTotal: official || good.length, total: good.length, legalities, ptcgoCode: dex.code,
      releaseDate: dex.releaseDate, updatedAt: `${dex.releaseDate} 00:00:00`, images: { symbol: `${image}/symbol.png`, logo: `${image}/logo.png` },
    }
    save(setId, { source, sets: known ? [] : [set], cards: { [setId]: good } })
    console.log(`- **${known?.name ?? set.name}** (\`${setId}\`): ${good.length} cards${known ? ' added' : ', a new set'}.${bad.length ? ` Left out ${bad.map((card) => card.number).join(', ')} (${reasons}).` : ''}`)
  }

  for (const wanted of SHOP_SETS) {
    if (sets.has(wanted.id)) { console.log(`- **${wanted.name}** (\`${wanted.id}\`): the source data has it now, so it can be removed from SHOP_SETS.`); continue }
    // Trainers are named the same through the years but are labelled differently, so only Pokémon learn from other prints.
    const { dex, products } = readSet(wanted, await tcgplayerGroup(cache, wanted.group), facts)
    const cards = dex.cards.map((card): RawCard => ({ ...convertCard(card, dex, wanted.id, species, card.category === 'Pokemon' ? prints : undefined), images: productPicture(products.get(card.number)!) }))
    const bad = cards.filter(flaw)
    if (bad.length) { console.log(`- **${wanted.name}** (\`${wanted.id}\`): left out. Incomplete at TCGplayer: ${bad.map((card) => `${card.number} (${flaw(card)})`).join(', ')}.`); continue }
    const legalities = { unlimited: 'Legal', expanded: 'Legal' }
    for (const card of cards) { card.legalities = legalities; if (wanted.rarity) card.rarity = wanted.rarity }
    const image = (kind: string) => `https://images.scrydex.com/pokemon/${wanted.id}-${kind}/${kind}`
    const set: CardSet = { id: wanted.id, name: wanted.name, series: wanted.series, printedTotal: wanted.cards, total: cards.length, legalities, ptcgoCode: wanted.code, releaseDate: wanted.releaseDate, updatedAt: `${wanted.releaseDate} 00:00:00`, images: { symbol: image('symbol'), logo: image('logo') } }
    save(wanted.id, { source: 'TCGplayer', sets: [set], cards: { [wanted.id]: cards }, links: Object.fromEntries(cards.map((card) => [card.id, { tp: products.get(card.number)! }])) })
    console.log(`- **${set.name}** (\`${set.id}\`): ${cards.length} cards, a new set from TCGplayer.`)
  }

  const folder = new URL('../imported/', import.meta.url)
  await mkdir(folder, { recursive: true })
  for (const [name, text] of files) await writeFile(new URL(name, folder), text)
  for (const name of await readdir(folder)) if (name.endsWith('.json') && !files.has(name)) await rm(new URL(name, folder))
  console.log(`\n${added} cards come from TCGdex and TCGplayer.`)
}
