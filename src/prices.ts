/**
 * Daily prices. Both sources are public bulk files, so a full refresh never needs one request per card.
 * TCGplayer (USD) comes through tcgcsv.com, Cardmarket (EUR) from its own published price guide.
 */
import { addressSetting } from './settings.ts'
import type { Store } from './store.ts'
import type { TcgPrice } from './types.ts'

/** Another address is for a copy of your own, and for tests. */
const TCGCSV = addressSetting('TCGCSV_URL', 'https://tcgcsv.com')
const POKEMON = 3
/** tcgcsv.com asks for one request at a time with 100 ms in between, and no download when nothing is new: https://tcgcsv.com/docs#usage-guidelines */
export const TCGCSV_PAUSE = 100
const pause = () => new Promise((resolve) => setTimeout(resolve, TCGCSV_PAUSE))
const CARDMARKET = addressSetting('CARDMARKET_URL', 'https://downloads.s3.cardmarket.com/productCatalog/priceGuide/price_guide_6.json')

type TcgRow = { productId: number; subTypeName: string; lowPrice: number | null; midPrice: number | null; highPrice: number | null; marketPrice: number | null; directLowPrice: number | null }
type CmRow = { idProduct: number } & Record<string, number | null>
export type Prices = {
  tcgplayer?: { updatedAt: string; products: Record<string, Record<string, TcgPrice>> }
  cardmarket?: { updatedAt: string; products: Record<string, CmRow> }
}

async function get<T>(url: string): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      const response = await fetch(url, { headers: { 'User-Agent': 'openptcg/0.1' }, signal: AbortSignal.timeout(60_000) })
      if (!response.ok) throw new Error(`${response.status} from ${url}`)
      return (url.endsWith('.txt') ? await response.text() : await response.json()) as T
    } catch (error) {
      if (attempt === 4) throw error
      await new Promise((resolve) => setTimeout(resolve, attempt * 1500))
    }
  }
}

const slashDate = (iso: string) => new Date(iso).toISOString().slice(0, 10).replaceAll('-', '/')
/** Apps expect a number or null, whatever the shop sends. */
const number = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) ? value : null)
/** "Reverse Holofoil" becomes "reverseHolofoil", "1st Edition Holofoil" becomes "1stEditionHolofoil". */
export const priceType = (name: string) => name.replaceAll(' ', '').replace(/^[A-Z]/, (c) => c.toLowerCase())

export async function fetchTcgplayer(wanted: Set<number>, saved?: Prices['tcgplayer']): Promise<NonNullable<Prices['tcgplayer']>> {
  const updatedAt = slashDate((await get<string>(`${TCGCSV}/last-updated.txt`)).trim())
  if (saved?.updatedAt === updatedAt) return saved
  await pause()
  const groups = (await get<{ results: { groupId: number }[] }>(`${TCGCSV}/tcgplayer/${POKEMON}/groups`)).results.map((g) => g.groupId)
  const products: Record<string, Record<string, TcgPrice>> = {}
  for (const group of groups) {
    await pause()
    const rows = (await get<{ results: TcgRow[] }>(`${TCGCSV}/tcgplayer/${POKEMON}/${group}/prices`)).results
    for (const row of rows) {
      if (!wanted.has(row.productId)) continue
      const entry = (products[row.productId] ??= {})
      entry[priceType(row.subTypeName)] = { low: number(row.lowPrice), mid: number(row.midPrice), high: number(row.highPrice), market: number(row.marketPrice), directLow: number(row.directLowPrice) }
    }
  }
  return { updatedAt, products }
}

export type CardmarketGuide = { createdAt: string; priceGuides: CmRow[] }
/** The prices we want, and the whole file they came from. */
export async function fetchCardmarket(wanted: Set<number>): Promise<{ prices: NonNullable<Prices['cardmarket']>; guide: CardmarketGuide }> {
  const guide = await get<CardmarketGuide>(CARDMARKET)
  const products: Record<string, CmRow> = {}
  for (const row of guide.priceGuides) if (wanted.has(row.idProduct)) products[row.idProduct] = row
  if (!/^\d{4}-\d\d-\d\d/.test(guide.createdAt)) throw new Error(`Cardmarket sent the date "${guide.createdAt}"`)
  return { prices: { updatedAt: guide.createdAt.slice(0, 10).replaceAll('-', '/'), products }, guide }
}

const STALE_AFTER = 3 * 24 * 60 * 60 * 1000
/** Both shops publish every day, so prices older than three days mean that something is wrong. */
export const isStale = (updatedAt: string | null | undefined) => !updatedAt || Date.now() - Date.parse(`${updatedAt.replaceAll('/', '-')}T00:00:00Z`) > STALE_AFTER

/** Cardmarket's file says 0.02 for some cards worth hundreds of euros. Such a trend is far below the lowest offer and both averages. A card that really costs 2 cents is not. */
export function brokenTrend(row: CmRow, foil: '' | '-holo'): boolean {
  const trend = number(row[`trend${foil}`]) ?? 0, low = number(row[`low${foil}`]) ?? 0
  return trend > 0 && low >= 0.1 && [low, row[`avg7${foil}`], row[`avg30${foil}`]].every((other) => trend <= (number(other) ?? 0) / 5)
}

/** The original API sent 0.0 for values Cardmarket did not have, and apps rely on numbers being there. */
function cardmarketPrices(row: CmRow, reverse: boolean): Record<string, number> {
  const normal = (key: string) => number(row[key]) ?? 0
  const foil = (key: string) => (reverse ? number(row[`${key}-holo`]) ?? 0 : 0)
  return {
    averageSellPrice: normal('avg'), lowPrice: normal('low'), trendPrice: normal(brokenTrend(row, '') ? 'avg7' : 'trend'),
    germanProLow: 0, suggestedPrice: 0,
    reverseHoloSell: foil('avg'), reverseHoloLow: foil('low'), reverseHoloTrend: foil(brokenTrend(row, '-holo') ? 'avg7' : 'trend'),
    lowPriceExPlus: normal('low'),
    avg1: normal('avg1'), avg7: normal('avg7'), avg30: normal('avg30'),
    reverseHoloAvg1: foil('avg1'), reverseHoloAvg7: foil('avg7'), reverseHoloAvg30: foil('avg30'),
  }
}

/** Whether a product has the shop's main prices. Some never do, but when most lose them the shop has renamed the field. */
export const tcgplayerPriced = (product: Record<string, TcgPrice> | null) => Object.values(product ?? {}).some((price) => number(price?.market) !== null)
export const cardmarketPriced = (product: CmRow | null) => number(product?.avg) !== null && number(product?.trend) !== null

/**
 * Keeps the old prices when a download has no prices, or has lost more than a tenth of the products we want that had one.
 * A shop's file can be cut short or change format, and that must not wipe good prices.
 */
export function acceptPrices<P>(fresh: { updatedAt: string; products: Record<string, P> }, old: { products: Record<string, P> } | undefined, wanted: Set<number>, priced: (product: P) => boolean): { updatedAt: string; products: Record<string, P> } {
  const now = Object.values(fresh.products).filter(priced).length
  const before = Object.entries(old?.products ?? {}).filter(([id, product]) => wanted.has(Number(id)) && priced(product)).length
  if (now === 0 || now < before * 0.9) throw new Error(`Only ${now} products with a price, ${before} before. If the shop really dropped them, delete prices.json and restart`)
  return fresh
}

/** Reads saved prices. A shop whose part is damaged is left out, and the next download replaces it. */
export function readSaved(text: string): Prices {
  const saved = JSON.parse(text) as Prices | null
  const usable = (shop: { updatedAt?: unknown; products?: unknown } | undefined) =>
    typeof shop?.updatedAt === 'string' && /^\d{4}\/\d\d\/\d\d$/.test(shop.updatedAt) && typeof shop.products === 'object' && shop.products !== null
  return { tcgplayer: usable(saved?.tcgplayer) ? saved!.tcgplayer : undefined, cardmarket: usable(saved?.cardmarket) ? saved!.cardmarket : undefined }
}

export function applyPrices(store: Store, prices: Prices, publicUrl: string): void {
  for (const card of store.cards) {
    const link = store.links[card.id]
    const tcg = link?.tp === undefined ? undefined : prices.tcgplayer?.products[link.tp]
    const cm = link?.cm === undefined ? undefined : prices.cardmarket?.products[link.cm]
    delete card.tcgplayer
    delete card.cardmarket
    if (tcg) card.tcgplayer = { url: `${publicUrl}/prices/tcgplayer/${card.id}`, updatedAt: prices.tcgplayer!.updatedAt, prices: tcg }
    if (cm) card.cardmarket = { url: `${publicUrl}/prices/cardmarket/${card.id}`, updatedAt: prices.cardmarket!.updatedAt, prices: cardmarketPrices(cm, link?.reverse === 1) }
  }
}

export function shopUrl(store: Store, shop: string, cardId: string): string | undefined {
  const link = store.links[cardId]
  if (shop === 'tcgplayer' && link?.tp !== undefined) return `https://www.tcgplayer.com/product/${link.tp}`
  if (shop === 'cardmarket' && link?.cm !== undefined) return `https://www.cardmarket.com/en/Pokemon/Products?idProduct=${link.cm}`
  return undefined
}
