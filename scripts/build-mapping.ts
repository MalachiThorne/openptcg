/**
 * Builds mapping/links.json: which TCGplayer and Cardmarket product each card is.
 * TCGdex (MIT) suggests products and pictures, and the shops' own product lists decide.
 * Usage: node scripts/build-mapping.ts <path to a clone of https://github.com/tcgdex/cards-database> [folder to keep the shops' lists in]
 */
import { writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { link } from './links.ts'
import { cardmarketMatcher, tcgplayerMatcher } from './match.ts'
import { cardmarketProducts, nameKey, numberKey, tcgplayerProducts, tcgplayerReverse } from './shops.ts'
import { loadTcgdex } from './tcgdex.ts'
import { loadCards } from '../src/load.ts'
import type { CardSet, PriceLink, RawCard } from '../src/types.ts'
import { OUR_ID, ourId } from './sets.ts'

const clone = process.argv[2]
if (!clone) throw new Error('Usage: node scripts/build-mapping.ts <path to a tcgdex/cards-database clone> [cache folder]')
const cache = process.argv[3] ?? fileURLToPath(new URL('../data/shops', import.meta.url))

/** Sets whose names differ between the two projects. */
const SAME_SET = Object.fromEntries(Object.entries(OUR_ID).map(([theirs, ours]) => [ours, theirs]))

const setKey = (name: string) => name.toLowerCase().replace(/&/g, 'and').replace(/pok[eé]mon|set$|[^a-z0-9]/g, '')

const { datasets } = await loadCards()
/** Cards that were read from a TCGplayer product, so there is nothing to work out. */
const given = Object.assign({}, ...datasets.map((data) => (data as { links?: Record<string, PriceLink> }).links ?? {})) as Record<string, PriceLink>
const base = { sets: [...new Map(datasets.flatMap((data) => data.sets).map((set) => [set.id, set])).values()] as CardSet[], cards: {} as Record<string, RawCard[]> }
for (const data of datasets) for (const [id, cards] of Object.entries(data.cards)) (base.cards[id] ??= []).push(...cards)
const dexSets = await loadTcgdex(clone)
const byId = new Map(dexSets.map((set) => [set.id, set]))
const byName = new Map(dexSets.map((set) => [setKey(set.name), set]))

const imported = new Map(dexSets.map((set) => [ourId(set.id), set]))

const { products } = await tcgplayerProducts(cache)
const matchTcgplayer = tcgplayerMatcher(products)
const matchCardmarket = cardmarketMatcher(await cardmarketProducts(cache))

const links: Record<string, PriceLink> = {}
const report: string[] = []
let total = 0
for (const set of base.sets) {
  const dex = byId.get(SAME_SET[set.id] ?? '') ?? imported.get(set.id) ?? byName.get(setKey(set.name))
  const cards = base.cards[set.id] ?? []
  total += cards.length
  if (!dex && !cards.some((card) => given[card.id])) report.push(`${set.id}: not in TCGdex`)
  const byNumber = new Map((dex?.cards ?? []).map((card) => [numberKey(card.number), card]))
  // Some reprint sets are numbered differently. A name that appears once on both sides is still a safe match.
  const uniqueName = (name: string) => cards.filter((c) => nameKey(c.name) === name).length === 1 && dex?.cards.filter((c) => nameKey(c.name) === name).length === 1
  const hinted = new Map<string, PriceLink>()
  for (const card of cards) {
    const name = nameKey(card.name)
    // Names must agree too, so a numbering difference can never attach the wrong price.
    const agrees = (other: string) => other.includes(name) || name.includes(other)
    const numbered = byNumber.get(numberKey(card.number))
    const match = numbered && agrees(nameKey(numbered.name)) ? numbered : uniqueName(name) ? dex!.cards.find((c) => nameKey(c.name) === name) : undefined
    if (match) hinted.set(card.id, link(match, dex!))
  }
  const hints = (key: 'tp' | 'cm') => new Map([...hinted].flatMap(([id, l]) => (l[key] === undefined ? [] : [[id, l[key]] as const])))
  const tcgplayer = matchTcgplayer(cards, hints('tp')), cardmarket = matchCardmarket(cards, hints('cm'))
  for (const card of cards) {
    const { img, reverse } = hinted.get(card.id) ?? {}, tp = given[card.id]?.tp ?? tcgplayer.get(card.id), cm = cardmarket.get(card.id)
    const entry: PriceLink = { ...(img && { img }), ...(tp && { tp }), ...(cm && { cm }), ...(reverse && { reverse }) }
    if (Object.keys(entry).length) links[card.id] = entry
  }
  const lacking = [tcgplayer, cardmarket].map((found) => cards.length - found.size)
  if (Math.max(...lacking) > cards.length * 0.1) report.push(`${set.id} (${set.name}), ${cards.length} cards: ${lacking[0]} without TCGplayer, ${lacking[1]} without Cardmarket`)
}
// TCGdex's variants are not complete, so a reverse holo that TCGplayer lists counts too.
const linked = new Set(Object.values(links).map((entry) => entry.tp))
const reversed = await tcgplayerReverse(cache, new Set(products.filter((product) => linked.has(product.id)).map((product) => product.group)))
for (const entry of Object.values(links)) if (entry.tp && reversed.has(entry.tp)) entry.reverse = 1
await writeFile(new URL('../mapping/links.json', import.meta.url), `{\n${Object.entries(links).map(([id, l]) => `${JSON.stringify(id)}:${JSON.stringify(l)}`).join(',\n')}\n}\n`)
const all = Object.values(links)
console.log(report.join('\n'))
console.log(`${all.length} of ${total} cards matched; ${all.filter((l) => l.tp).length} with TCGplayer, ${all.filter((l) => l.cm).length} with Cardmarket`)
