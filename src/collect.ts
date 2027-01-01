/** Downloads the day's prices and keeps them. The server does this while it runs, and scripts/collect-prices.ts does it as a scheduled job. */
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { acceptPrices, cardmarketPriced, fetchCardmarket, fetchTcgplayer, readSaved, tcgplayerPriced, type CardmarketGuide, type Prices } from './prices.ts'
import { pricesDir } from './settings.ts'
import type { Store } from './store.ts'

const priceFile = new URL('prices.json', pricesDir)
const DAY = 24 * 60 * 60 * 1000

/** The last saved prices, or none when there are none yet or the file is damaged. */
export const savedPrices = (): Promise<Prices> => readFile(priceFile, 'utf8').then(readSaved).catch((error: NodeJS.ErrnoException) => {
  if (error.code !== 'ENOENT') console.error('Saved prices could not be read, starting without them:', error.message)
  return {}
})

/** Milliseconds until the next look. The shops publish once a day at changing times, so looking once a day can miss a day. After a problem it is an hour. */
export const nextLook = (complete: boolean): number => (complete ? 6 : 1) * 60 * 60 * 1000

export type Download = { prices: Prices; updated: number; ok: { tcgplayer: boolean; cardmarket: boolean } }
/**
 * Each shop is independent: if one fails, the other still updates and the old prices stay.
 * `keepGuide` gets Cardmarket's whole file as soon as it is here, even when its prices are then refused.
 */
export async function downloadPrices(links: Store['links'], old: Prices, keepGuide?: (guide: CardmarketGuide) => Promise<void>): Promise<Download> {
  const wanted = (key: 'tp' | 'cm') => new Set(Object.values(links).flatMap((link) => link[key] ?? []))
  const tp = wanted('tp'), cm = wanted('cm')
  const [tcgplayer, cardmarket] = await Promise.allSettled([
    fetchTcgplayer(tp, old.tcgplayer).then((fresh) => acceptPrices(fresh, old.tcgplayer, tp, tcgplayerPriced)),
    fetchCardmarket(cm).then(async ({ prices, guide }) => {
      await keepGuide?.(guide)
      return acceptPrices(prices, old.cardmarket, cm, cardmarketPriced)
    }),
  ])
  if (tcgplayer.status === 'rejected') console.error('TCGplayer price refresh failed:', tcgplayer.reason)
  if (cardmarket.status === 'rejected') console.error('Cardmarket price refresh failed:', cardmarket.reason)
  return {
    prices: {
      tcgplayer: tcgplayer.status === 'fulfilled' ? tcgplayer.value : old.tcgplayer,
      cardmarket: cardmarket.status === 'fulfilled' ? cardmarket.value : old.cardmarket,
    },
    ok: { tcgplayer: tcgplayer.status === 'fulfilled', cardmarket: cardmarket.status === 'fulfilled' },
    updated: [tcgplayer, cardmarket].filter(({ status }) => status === 'fulfilled').length,
  }
}

/** Written next to the real file first, so that a stop halfway never leaves half a file. The server and the job may do this at once, so each uses its own name. */
export async function writeWhole(file: URL, content: string | Buffer): Promise<void> {
  await mkdir(new URL('.', file), { recursive: true })
  const temporary = new URL(`${file.href}.${process.pid}.tmp`)
  await writeFile(temporary, content)
  await rename(temporary, file)
}

export async function savePrices(prices: Prices): Promise<void> {
  await writeWhole(priceFile, JSON.stringify(prices))
  console.log(`Prices updated: TCGplayer ${prices.tcgplayer?.updatedAt ?? 'none'}, Cardmarket ${prices.cardmarket?.updatedAt ?? 'none'}`)
}

/** Days without prices between the first and the last saved day. Days are written like 2026/12/30, in order. */
export function gapsIn(days: readonly string[]): string[] {
  const time = (day: string) => Date.parse(`${day.replaceAll('/', '-')}T00:00:00Z`)
  const first = days[0], last = days.at(-1)
  if (first === undefined || last === undefined) return []
  const have = new Set(days), gaps: string[] = []
  for (let at = time(first); at < time(last); at += DAY) {
    const day = new Date(at).toISOString().slice(0, 10).replaceAll('-', '/')
    if (!have.has(day)) gaps.push(day)
  }
  return gaps
}
