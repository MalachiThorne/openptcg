/**
 * Collects the day's prices without running the server. Meant for a scheduled job that runs a few times a day. Running it again is safe.
 * Usage: node scripts/collect-prices.ts
 *
 * In PRICES_DIR it writes:
 *   prices.json                     today's prices, which the server reads when it starts
 *   history.db                      one price per card and day
 *   cardmarket/2026-12-30.json.gz   Cardmarket's whole file, about 2 MB a day. Cardmarket has no archive, and this keeps
 *                                   the prices of cards that are linked to a product only later
 *
 * TCGplayer days it missed are filled from tcgcsv.com's archive, which needs 7-Zip. Cardmarket's cannot be filled.
 * Ends with code 1 when anything is missing, so the job shows as failed. A day that is lost for good is reported once.
 */
import { spawnSync } from 'node:child_process'
import { stat } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { gzip } from 'node:zlib'
import { downloadPrices, gapsIn, savedPrices, savePrices, writeWhole } from '../src/collect.ts'
import { openHistory, type Shop } from '../src/history.ts'
import { loadStore } from '../src/load.ts'
import { isStale, type CardmarketGuide } from '../src/prices.ts'
import { pricesDir } from '../src/settings.ts'
import { ensureData } from './fetch-data.ts'

/** The archive allows one day every 30 seconds, so a long gap is filled over several runs. */
const FILL_AT_ONCE = 30
/** A recent day may still appear in the archive. */
const GIVE_UP_AFTER = 7 * 24 * 60 * 60 * 1000
const dash = (day: string) => day.replaceAll('/', '-')
const problems: string[] = []

async function keepGuide(guide: CardmarketGuide): Promise<void> {
  const file = new URL(`cardmarket/${guide.createdAt.slice(0, 10)}.json.gz`, pricesDir)
  const packed = await promisify(gzip)(JSON.stringify(guide))
  // If the day was saved before, the fuller file stays.
  const saved = await stat(file).then(({ size }) => size, () => 0)
  if (packed.length > saved) await writeWhole(file, packed)
}

/** Returns whether the archive could be asked. */
function fillTcgplayer(days: readonly string[]): boolean {
  const first = days[0], last = days.at(-1)
  if (!first || !last) return true
  console.log(`Filling ${days.length} missed TCGplayer days, from ${first} to ${last}`)
  const script = fileURLToPath(new URL('backfill-prices.ts', import.meta.url))
  const { status } = spawnSync(process.execPath, [...process.execArgv, script, dash(first), dash(last)], { stdio: 'inherit' })
  if (status !== 0) problems.push("TCGplayer's missed days could not be filled")
  return status === 0
}

async function saveHistory(): Promise<void> {
  const history = openHistory(fileURLToPath(new URL('history.db', pricesDir)))
  try {
    await history.saveToday(prices)
    const missed = (shop: Shop) => { const lost = history.lostDays(shop); return gapsIn(history.days(shop)).filter((day) => !lost.has(day)) }
    const looked = missed('tcgplayer').slice(0, FILL_AT_ONCE), answered = fillTcgplayer(looked)
    const tcgplayer = missed('tcgplayer'), cardmarket = missed('cardmarket')
    if (tcgplayer.length) problems.push(`TCGplayer has no prices for ${tcgplayer.join(', ')}`)
    if (cardmarket.length) problems.push(`Cardmarket has no prices for ${cardmarket.join(', ')}`)
    if (answered) history.giveUp('tcgplayer', looked.filter((day) => tcgplayer.includes(day) && Date.now() - Date.parse(dash(day)) > GIVE_UP_AFTER))
    history.giveUp('cardmarket', cardmarket)
  } finally { history.close() }
}

console.log(`Collecting prices at ${new Date().toISOString()}`)
await ensureData()
const { links } = await loadStore('original')
const { prices, updated } = await downloadPrices(links, await savedPrices(), keepGuide)
if (updated < 2) problems.push('a shop could not be read')
for (const [shop, data] of [['TCGplayer', prices.tcgplayer], ['Cardmarket', prices.cardmarket]] as const) {
  if (isStale(data?.updatedAt)) problems.push(`${shop}'s newest prices are from ${data?.updatedAt ?? 'never'}`)
}
if (updated > 0) {
  await savePrices(prices)
  await saveHistory()
}
if (problems.length) {
  console.error(`Not complete: ${problems.join('; ')}`)
  process.exitCode = 1
} else console.log('Complete')
