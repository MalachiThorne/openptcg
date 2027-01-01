/** The two shops' own product lists. A link is only kept when the shop's list agrees that it is the same card. */
import { existsSync } from 'node:fs'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { TCGCSV_PAUSE } from '../src/prices.ts'

const TCGCSV = 'https://tcgcsv.com/tcgplayer/3'
const CARDMARKET = 'https://downloads.s3.cardmarket.com/productCatalog/productList/products_singles_6.json'

export type TcgProduct = { id: number; group: number; name: string; number: string; plain: boolean }
/** A product as TCGplayer lists it. */
export type ShopRow = { productId: number; name: string; imageCount: number; extendedData: { name: string; value: string }[] }
export type CmProduct = { id: number; expansion: number; name: string; moves: string[] }

export const nameKey = (name: string) => name.toLowerCase().replace(/[★☆]|\bstar\b/g, ' star ').replace(/δ|\(?delta species\)?/g, ' delta ').replace(/♀/g, ' f ').replace(/♂/g, ' m ').normalize('NFD').replace(/[^a-z0-9]/g, '')
/** "TG05/TG30" and "005/185" become "tg5" and "5". */
export const numberKey = (number: string) => number.split('/')[0]!.trim().toLowerCase().replace(/^([a-z]*)0+(?=\d)/, '$1')

/** Prints sold as separate products beside the ordinary card. */
const SPECIAL = /prerelease|staff|stamp|cosmos|pattern|ball\b|jumbo|league|winner|exclusive|cracked|reverse|promo|championship|error|sheen|mirror|play!|energy symbol|holiday|binder|deck|tournament|judge|worlds|\bgym\b|championships/i

export const tcgplayerGroup = async (cache: string, group: number) => (await cached<{ results: ShopRow[] }>(cache, `tp_${group}.json`, `${TCGCSV}/${group}/products`)).results

const tcgplayerGroups = async (cache: string) => (await cached<{ results: { groupId: number; name: string; publishedOn: string }[] }>(cache, 'groups.json', `${TCGCSV}/groups`)).results

export async function tcgplayerProducts(cache: string): Promise<{ products: TcgProduct[]; groups: Map<number, string>; released: Map<number, string> }> {
  const list = await tcgplayerGroups(cache)
  const products: TcgProduct[] = []
  for (const group of list) {
    const rows = await tcgplayerGroup(cache, group.groupId)
    for (const row of rows) {
      const number = row.extendedData.find((data) => data.name === 'Number')?.value
      if (!number) continue
      // "Pikachu - 026/083 (Cosmos Holo)": the name, then the number again, then notes in brackets.
      const name = row.name.replace(/\(delta species\)/i, ' delta species').replace(/\s*[([][^)\]]*[)\]]/g, '').replace(/\s+-\s+[A-Z]*\d+[a-z]?(\/\S+)?\s*$/i, '')
      products.push({ id: row.productId, group: group.groupId, name: nameKey(name), number: numberKey(number), plain: !SPECIAL.test(row.name.slice(name.length)) })
    }
  }
  return { products, groups: new Map(list.map((group) => [group.groupId, group.name])), released: new Map(list.map((group) => [group.groupId, group.publishedOn.slice(0, 10)])) }
}

/** The rarity that TCGplayer gives each product, in its own words. */
export async function tcgplayerRarities(cache: string): Promise<Map<number, string>> {
  const rarities = new Map<number, string>()
  for (const group of await tcgplayerGroups(cache)) {
    for (const row of await tcgplayerGroup(cache, group.groupId)) {
      const rarity = row.extendedData.find((data) => data.name === 'Rarity')?.value
      if (rarity) rarities.set(row.productId, rarity)
    }
  }
  return rarities
}

/** The products in these groups that TCGplayer also lists as a reverse holo. */
export async function tcgplayerReverse(cache: string, groups: Iterable<number>): Promise<Set<number>> {
  const reverse = new Set<number>()
  for (const group of groups) {
    const rows = (await cached<{ results: { productId: number; subTypeName: string }[] }>(cache, `tp_${group}_prices.json`, `${TCGCSV}/${group}/prices`)).results
    for (const row of rows) if (row.subTypeName === 'Reverse Holofoil') reverse.add(row.productId)
  }
  return reverse
}

export async function cardmarketProducts(cache: string): Promise<CmProduct[]> {
  const list = (await cached<{ products: { idProduct: number; idExpansion: number; name: string }[] }>(cache, 'cm_products.json', CARDMARKET)).products
  return list.map((row) => {
    // "Houndoom [G] Lv.45 [Black Cry | Dark Slash]": the name, perhaps a level, then its abilities and attacks.
    const [, name = row.name, moves = ''] = /^(.*?)\s*(?:\[([^\]]*)\])?\s*$/.exec(row.name) ?? []
    return { id: row.idProduct, expansion: row.idExpansion, name: nameKey(name.replace(/ Lv\.\s?\d+/i, '').replace(/δ Delta Species/i, 'δ').replace(/ Gold Star/, ' ★').replace(' [4]', ' E4')), moves: moves.split('|').map(nameKey).filter(Boolean) }
  })
}

/** Downloads a list once, and reads the saved copy after that. */
export async function cached<T>(folder: string, name: string, url: string): Promise<T> {
  const file = join(folder, name)
  if (!existsSync(file)) {
    const response = await fetch(url, { headers: { 'User-Agent': 'openptcg/0.1' }, signal: AbortSignal.timeout(60_000) })
    if (!response.ok) throw new Error(`${response.status} from ${url}`)
    const text = await response.text()
    try { JSON.parse(text) } catch (error) { throw new Error(`${url} did not send a complete list: ${(error as Error).message}`) }
    // Renamed only when it is complete, so a run that is stopped halfway never leaves half a list behind.
    await mkdir(folder, { recursive: true })
    await writeFile(`${file}.tmp`, text)
    await rename(`${file}.tmp`, file)
    await new Promise((resolve) => setTimeout(resolve, TCGCSV_PAUSE))
  }
  return JSON.parse(await readFile(file, 'utf8')) as T
}
