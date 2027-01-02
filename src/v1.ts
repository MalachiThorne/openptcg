/** The older v1 API. It was deprecated years ago, but apps still call it, so the same shapes are served from the v2 data. */
import { filterWithinLimit, fold, foldInput } from './query.ts'
import { json } from './app.ts'
import type { Store } from './store.ts'
import type { Card, CardSet } from './types.ts'

const MAX_PAGE_SIZE = 1000
type V1Card = Record<string, unknown>

/** v1 has a single subtype: "MEGA" for Mega Evolutions and the stage for Pokémon Star, otherwise the most specific one. */
const v1Subtype = (subtypes: string[] = []) => (subtypes.includes('MEGA') ? 'MEGA' : subtypes.filter((s) => s !== 'Star').at(-1) ?? subtypes.at(-1))

/** "2020/08/14 09:35:00" to "08/14/2020 09:35:00" */
const v1Date = (date: string) => date.replace(/^(\d+)\/(\d+)\/(\d+)/, '$2/$3/$1')

function toV1(card: Card): V1Card {
  const out: V1Card = {
    id: card.id, name: card.name, nationalPokedexNumber: card.nationalPokedexNumbers?.[0], imageUrl: card.images.small, imageUrlHiRes: card.images.large,
    types: card.types, supertype: card.supertype, subtype: v1Subtype(card.subtypes), evolvesFrom: card.evolvesFrom, ability: card.abilities?.[0], ancientTrait: card.ancientTrait,
    level: card.level, hp: card.hp, retreatCost: card.retreatCost, convertedRetreatCost: card.convertedRetreatCost, number: card.number, artist: card.artist, rarity: card.rarity,
    series: card.set.series, set: card.set.name, setCode: card.set.id, text: card.rules, attacks: card.attacks, resistances: card.resistances, weaknesses: card.weaknesses,
  }
  for (const [key, value] of Object.entries(out)) if (value === undefined || (Array.isArray(value) && value.length === 0)) delete out[key]
  return out
}

const toV1Set = (set: CardSet) => ({
  code: set.id, ptcgoCode: set.ptcgoCode, name: set.name, series: set.series, totalCards: set.total,
  standardLegal: set.legalities.standard === 'Legal', expandedLegal: set.legalities.expanded === 'Legal',
  releaseDate: v1Date(set.releaseDate), symbolUrl: set.images.symbol, logoUrl: set.images.logo, updatedAt: v1Date(set.updatedAt),
})

/** A list, such as the damage of every attack, fits when one of its entries does. */
const entries = (value: unknown): unknown[] => (Array.isArray(value) ? value : [value])

/** "a|b" means either, "a,b" means both. Numbers take gt, gte, lt and lte prefixes. */
function matches(value: unknown, wanted: string): boolean {
  const single = (text: string) => {
    const bound = /^(gte|gt|lte|lt)(\d+)$/.exec(text)
    if (bound) {
      const limit = Number(bound[2])
      return entries(value).some((entry) => {
        const have = Number(entry)
        if (entry === undefined || entry === '' || !Number.isFinite(have)) return false
        return bound[1] === 'gte' ? have >= limit : bound[1] === 'gt' ? have > limit : bound[1] === 'lte' ? have <= limit : have < limit
      })
    }
    return Array.isArray(value) ? value.some((v) => fold(String(v)).includes(foldInput(text))) : value !== undefined && fold(String(value)).includes(foldInput(text))
  }
  return wanted.includes('|') ? wanted.split('|').some(single) : wanted.split(',').every(single)
}
const WHOLE_VALUE = new Set(['id', 'code', 'setCode', 'number', 'supertype', 'subtype', 'rarity', 'nationalPokedexNumber', 'hp', 'retreatCost', 'convertedRetreatCost', 'ptcgoCode', 'standardLegal', 'expandedLegal'])
const equals = (value: unknown, wanted: string) => wanted.split(/[|,]/).some((text) => (/^(gt|lt)e?\d+$/.test(text) ? matches(value, text) : entries(value).some((entry) => fold(String(entry ?? '')) === foldInput(text))))

/** Friendly parameter names that point at something other than a top-level field. */
const SPECIAL: Record<string, (card: V1Card) => unknown> = {
  contains: (card) => ['ability', 'ancientTrait', 'text', 'attacks', 'weaknesses', 'resistances'].filter((key) => card[key] !== undefined),
  attackDamage: (card) => (card.attacks as Card['attacks'])?.map((a) => a.damage),
  attackCost: (card) => (card.attacks as Card['attacks'])?.flatMap((a) => a.cost ?? []),
  attackName: (card) => (card.attacks as Card['attacks'])?.map((a) => a.name),
  attackText: (card) => (card.attacks as Card['attacks'])?.map((a) => a.text),
  abilityName: (card) => (card.ability as { name?: string } | undefined)?.name,
  abilityText: (card) => (card.ability as { text?: string } | undefined)?.text,
  abilityType: (card) => (card.ability as { type?: string } | undefined)?.type,
  weaknesses: (card) => (card.weaknesses as Card['weaknesses'])?.map((w) => w.type),
  resistances: (card) => (card.resistances as Card['resistances'])?.map((r) => r.type),
}

function list(key: string, items: V1Card[], params: URLSearchParams, defaultSize: number): Response {
  const whole = (name: string, usual: number) => Math.max(1, Math.trunc(Number(params.get(name)) || usual))
  const page = whole('page', 1), pageSize = Math.min(MAX_PAGE_SIZE, whole('pageSize', defaultSize))
  const filters = [...params].filter(([name, value]) => name !== 'page' && name !== 'pageSize' && value !== '')
  const read = (item: V1Card, name: string) => (Object.hasOwn(SPECIAL, name) ? SPECIAL[name]!(item) : Object.hasOwn(item, name) ? item[name] : undefined)
  const found = filterWithinLimit(items, (item) => filters.every(([name, wanted]) => (WHOLE_VALUE.has(name) ? equals(item[name], wanted) : matches(read(item, name), wanted))))
  const data = found.slice((page - 1) * pageSize, page * pageSize)
  return json({ [key]: data }, 200, { 'Page-Size': String(pageSize), Count: String(data.length), 'Total-Count': String(found.length), 'Access-Control-Expose-Headers': 'Page-Size, Count, Total-Count' })
}

const cache = new WeakMap<Store, V1Card[]>()
function allCards(store: Store): V1Card[] {
  let cards = cache.get(store)
  if (!cards) cache.set(store, (cards = store.cardsByNumber.map(toV1)))
  return cards
}

export function handleV1(store: Store, resource: string | undefined, id: string | undefined, params: URLSearchParams): Response {
  const missing = () => json({ status: 404, error: 'Not Found' }, 404)
  if (resource === 'cards') {
    if (id === undefined) return list('cards', allCards(store), params, 100)
    const card = store.cardById.get(id)
    return card ? json({ card: toV1(card) }) : missing()
  }
  if (resource === 'sets') {
    if (id === undefined) return list('sets', store.sets.map(toV1Set), params, MAX_PAGE_SIZE)
    const set = store.setById.get(id)
    return set ? json({ set: toV1Set(set) }) : missing()
  }
  if (id === undefined && (resource === 'types' || resource === 'subtypes' || resource === 'supertypes')) return json({ [resource]: store.lists[resource] })
  return missing()
}
