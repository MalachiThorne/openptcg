import type { Card, CardSet, Correction, PriceLink, RawCard } from './types.ts'
import { HOME_PLAY, standardFormat, withStandard, type Format } from './legality.ts'
import { fold } from './query.ts'

export type Dataset = { sets: CardSet[]; cards: Record<string, RawCard[]> }
/** By card ID. */
export type Corrections = Record<string, Correction>
export type Images = 'original' | 'tcgdex'
export type Store = {
  sets: CardSet[]
  /** By release date, then number. */
  cards: Card[]
  /** The default order for card searches: by the digits in the number, then release date. */
  cardsByNumber: Card[]
  setById: Map<string, CardSet>
  cardById: Map<string, Card>
  links: Record<string, PriceLink>
  lists: { types: string[]; subtypes: string[]; supertypes: string[]; rarities: string[] }
}

function correct(card: RawCard, link: PriceLink, { tcgplayerProduct: tp, cardmarketProduct: cm, ...fields }: Correction): { card: RawCard; link: PriceLink } {
  const kept = <T extends object>(value: T) => Object.fromEntries(Object.entries(value).filter(([, v]) => v !== null && v !== undefined)) as T
  return { card: kept({ ...card, ...fields }) as RawCard, link: kept({ ...link, ...(tp !== undefined && { tp }), ...(cm !== undefined && { cm }) }) as PriceLink }
}

/** Later datasets win, card by card, so corrections and new sets layer over the base data. */
export function buildStore(datasets: Dataset[], priceLinks: Record<string, PriceLink>, images: Images = 'original', corrections: Corrections[] = [], format: (cards: Iterable<RawCard>) => Format = standardFormat): Store {
  const links = { ...priceLinks }
  const setById = new Map<string, CardSet>()
  const raw = new Map<string, Map<string, RawCard>>()
  for (const data of datasets) {
    for (const set of data.sets) setById.set(set.id, { ...set, printedTotal: set.printedTotal ?? set.total })
    for (const [setId, cards] of Object.entries(data.cards)) {
      const merged = raw.get(setId) ?? new Map<string, RawCard>()
      for (const card of cards) merged.set(card.id, card)
      raw.set(setId, merged)
    }
  }
  /** Cards with a picture chosen for them, usually because TCGdex has none. */
  const pictured = new Set<string>()
  for (const members of raw.values()) {
    for (const id of members.keys()) {
      for (const file of corrections) {
        const correction = file[id]
        if (!correction) continue
        const fixed = correct(members.get(id)!, links[id] ?? {}, correction)
        members.set(id, fixed.card)
        links[id] = fixed.link
        if (correction.images) pictured.add(id)
      }
    }
  }
  const standard = format([...raw.values()].flatMap((cards) => [...cards.values()]))
  for (const [id, set] of setById) {
    const members = [...(raw.get(id)?.values() ?? [])]
    // Apps page through a set until they reach its total, so it can never be less than the cards there are.
    setById.set(id, { ...set, total: Math.max(set.total, members.length), legalities: HOME_PLAY.has(id) ? {} : withStandard(set.legalities, standard.set(members)) })
  }
  const sets = [...setById.values()].sort((a, b) => compare(a.releaseDate, b.releaseDate))
  const cards: Card[] = []
  for (const set of sets) {
    const members = [...(raw.get(set.id)?.values() ?? [])].sort((a, b) => compare(a.number, b.number))
    for (const card of members) cards.push(embed({ ...card, legalities: HOME_PLAY.has(set.id) ? {} : withStandard(card.legalities ?? set.legalities, standard.card(card)) }, set, images === 'tcgdex' && !pictured.has(card.id) ? links[card.id]?.img : undefined))
  }
  const distinct = (pick: (card: Card) => string | string[] | undefined) =>
    [...new Set(cards.flatMap((card) => pick(card) ?? []))].sort()
  return {
    sets, cards, setById, links,
    cardsByNumber: [...cards].sort((a, b) => digits(a.number) - digits(b.number) || 0),
    cardById: new Map(cards.map((card) => [card.id, card])),
    lists: { types: distinct((c) => c.types), subtypes: distinct((c) => c.subtypes), supertypes: distinct((c) => c.supertype), rarities: distinct((c) => c.rarity) },
  }
}

/** Every field of a card, in the order the original API sends them. A field that is missing here never reaches an app. */
export const ORDER = ['id', 'name', 'supertype', 'subtypes', 'level', 'hp', 'types', 'evolvesFrom', 'evolvesTo', 'rules', 'ancientTrait', 'abilities', 'attacks', 'weaknesses', 'resistances', 'retreatCost', 'convertedRetreatCost', 'set', 'number', 'artist', 'rarity', 'flavorText', 'nationalPokedexNumbers', 'legalities', 'regulationMark', 'images'] as const satisfies readonly (keyof RawCard | 'set')[]
/** The type check fails here, and names the field, when one was added to RawCard but not to ORDER. */
type Forgotten = Exclude<keyof RawCard, (typeof ORDER)[number]>
const nothingForgotten: [Forgotten] extends [never] ? true : Forgotten = true

function embed(raw: RawCard, set: CardSet, image: string | undefined): Card {
  // A few recent source cards leave these out, and the official SDKs fail without them.
  const attacks = raw.attacks?.map((attack) => ({ ...attack, cost: attack.cost ?? [], damage: attack.damage ?? '', text: attack.text ?? '' }))
  const source: Card = { ...raw, attacks, legalities: raw.legalities ?? set.legalities, set }
  if (image) source.images = { small: `https://assets.tcgdex.net/en/${image}/low.png`, large: `https://assets.tcgdex.net/en/${image}/high.png` }
  const card: Record<string, unknown> = {}
  for (const key of ORDER) if (source[key] !== undefined) card[key] = source[key]
  return card as Card
}

const collator = new Intl.Collator('en', { numeric: true })
/** Orders numbers by value and text without regard to case or accents. Missing values are handled by the caller. */
export const compare = (a: unknown, b: unknown): number => compareReady(comparable(a), comparable(b))
/** A long list is sorted faster when each value is made ready once, not for every comparison. */
export const comparable = (value: unknown): number | string => (typeof value === 'number' ? value : fold(String(value)))
export const compareReady = (a: number | string, b: number | string): number => (typeof a === 'number' && typeof b === 'number' ? a - b : collator.compare(String(a), String(b)))

/** "TG04", "4" and "H4" all sort as 4, as they did in the original API. */
export const digits = (cardNumber: unknown): number => Number(/\d+/.exec(String(cardNumber))?.[0] ?? Number.MAX_SAFE_INTEGER)
