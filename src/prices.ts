/**
 * Daily prices. Both sources are public bulk files, so a full refresh never needs one request per card.
 * TCGplayer (USD) comes through tcgcsv.com, Cardmarket (EUR) from its own published price guide.
 */
import type { Store } from './store.ts'
import type { TcgPrice } from './types.ts'

const TCGCSV = 'https://tcgcsv.com'
const POKEMON = 3
const CARDMARKET = 'https://downloads.s3.cardmarket.com/productCatalog/priceGuide/price_guide_6.json'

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
/** "Reverse Holofoil" becomes "reverseHolofoil", "1st Edition Holofoil" becomes "1stEditionHolofoil". */
export const priceType = (name: string) => name.replaceAll(' ', '').replace(/^[A-Z]/, (c) => c.toLowerCase())

export async function fetchTcgplayer(wanted: Set<number>): Promise<NonNullable<Prices['tcgplayer']>> {
  const updated = await get<string>(`${TCGCSV}/last-updated.txt`)
  const groups = (await get<{ results: { groupId: number }[] }>(`${TCGCSV}/tcgplayer/${POKEMON}/groups`)).results.map((g) => g.groupId)
  const products: Record<string, Record<string, TcgPrice>> = {}
  await Promise.all(Array.from({ length: 6 }, async () => {
    for (let group = groups.pop(); group !== undefined; group = groups.pop()) {
      const rows = (await get<{ results: TcgRow[] }>(`${TCGCSV}/tcgplayer/${POKEMON}/${group}/prices`)).results
      for (const row of rows) {
        if (!wanted.has(row.productId)) continue
        const entry = (products[row.productId] ??= {})
        entry[priceType(row.subTypeName)] = { low: row.lowPrice, mid: row.midPrice, high: row.highPrice, market: row.marketPrice, directLow: row.directLowPrice }
      }
    }
  }))
  return { updatedAt: slashDate(updated.trim()), products }
}

export async function fetchCardmarket(wanted: Set<number>): Promise<NonNullable<Prices['cardmarket']>> {
  const guide = await get<{ createdAt: string; priceGuides: CmRow[] }>(CARDMARKET)
  const products: Record<string, CmRow> = {}
  for (const row of guide.priceGuides) if (wanted.has(row.idProduct)) products[row.idProduct] = row
  return { updatedAt: guide.createdAt.slice(0, 10).replaceAll('-', '/'), products }
}

/** The original API sent 0.0 for values Cardmarket did not have, and apps rely on numbers being there. */
function cardmarketPrices(row: CmRow, reverse: boolean): Record<string, number> {
  const normal = (key: string) => row[key] ?? 0
  const foil = (key: string) => (reverse ? row[`${key}-holo`] ?? 0 : 0)
  return {
    averageSellPrice: normal('avg'), lowPrice: normal('low'), trendPrice: normal('trend'),
    germanProLow: 0, suggestedPrice: 0,
    reverseHoloSell: foil('avg'), reverseHoloLow: foil('low'), reverseHoloTrend: foil('trend'),
    lowPriceExPlus: normal('low'),
    avg1: normal('avg1'), avg7: normal('avg7'), avg30: normal('avg30'),
    reverseHoloAvg1: foil('avg1'), reverseHoloAvg7: foil('avg7'), reverseHoloAvg30: foil('avg30'),
  }
}

/**
 * Keeps the old prices when a download is empty or has lost most of its products.
 * A shop's file can be cut short or change format, and that must not wipe every price.
 */
export function acceptPrices<T extends { products: object }>(fresh: T, old: T | undefined): T {
  const now = Object.keys(fresh.products).length, before = Object.keys(old?.products ?? {}).length
  if (now === 0 || now < before / 2) throw new Error(`Only ${now} products, ${before} before`)
  return fresh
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
