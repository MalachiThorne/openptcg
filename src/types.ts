export type Legalities = { unlimited?: string; expanded?: string; standard?: string }

export type CardSet = {
  id: string
  name: string
  series: string
  printedTotal?: number
  total: number
  legalities: Legalities
  ptcgoCode?: string
  releaseDate: string
  updatedAt: string
  /** Some Japanese sets have none. */
  images: { symbol?: string; logo?: string }
}

export type TcgPrice = { low: number | null; mid: number | null; high: number | null; market: number | null; directLow: number | null }
export type PriceBlock<P> = { url: string; updatedAt: string; prices: P }

/** A card as stored in the open data files: no set or prices embedded. */
export type RawCard = {
  id: string
  name: string
  supertype: string
  subtypes?: string[]
  level?: string
  hp?: string
  types?: string[]
  evolvesFrom?: string
  evolvesTo?: string[]
  rules?: string[]
  ancientTrait?: { name: string; text: string }
  abilities?: { name: string; text: string; type: string }[]
  attacks?: { name: string; cost?: string[]; convertedEnergyCost: number; damage?: string; text?: string }[]
  weaknesses?: { type: string; value: string }[]
  resistances?: { type: string; value: string }[]
  retreatCost?: string[]
  convertedRetreatCost?: number
  number: string
  artist?: string
  rarity?: string
  flavorText?: string
  nationalPokedexNumbers?: number[]
  legalities?: Legalities
  regulationMark?: string
  /** Many Japanese cards have none. */
  images: { small?: string; large?: string }
}

export type Card = RawCard & {
  set: CardSet
  tcgplayer?: PriceBlock<Record<string, TcgPrice>>
  cardmarket?: PriceBlock<Record<string, number>>
}

/** Only the fields to change. `null` removes a field. The two product numbers set the card's price links. */
export type Correction = { [K in keyof Omit<RawCard, 'id'>]?: RawCard[K] | null } & { tcgplayerProduct?: number | null; cardmarketProduct?: number | null }

/** Where a card lives on the price sites. Keys are kept short because there are 20,000 of these. */
export type PriceLink = { tp?: number; cm?: number; reverse?: 1; img?: string }
