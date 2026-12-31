/**
 * Fills the price history with TCGplayer's past prices, from the daily archive tcgcsv.com keeps since February 8, 2024.
 * Cardmarket has no such archive, so its history starts on the day a server first runs with HISTORY=on.
 * Usage: node scripts/backfill-prices.ts [first day] [last day]     such as 2024-02-08 2026-12-29
 *
 * All days are about 3 GB and take about 9 hours, because the site limits how often we may ask.
 * It also asks that nobody downloads a day twice, so the archives are kept in data/archive. Don't delete them, and don't run this every day.
 * Writes history.db in PRICES_DIR. Can be stopped and started again. Needs 7-Zip.
 */
import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { openHistory, type Price } from '../src/history.ts'
import { loadStore } from '../src/load.ts'
import { priceType } from '../src/prices.ts'
import { pricesDir, root } from '../src/settings.ts'

const POKEMON = '3', DAY = 24 * 60 * 60 * 1000
const MINUTE = 60 * 1000
/** The site allows one archive every 5 seconds, but has stopped us at that pace, and at one every 15. */
let pause = 30_000
const run = promisify(execFile)
const sevenZip = process.env.SEVEN_ZIP ?? ['C:/Program Files/7-Zip/7z.exe', '/usr/bin/7zz', '/usr/bin/7z', '/opt/homebrew/bin/7zz'].find(existsSync) ?? '7z'
const archives = process.env.ARCHIVE_DIR ?? fileURLToPath(new URL('data/archive/', root))

const [first = '2024-02-08', last = new Date(Date.now() - DAY).toISOString().slice(0, 10)] = process.argv.slice(2)
for (const date of [first, last]) if (!/^\d{4}-\d\d-\d\d$/.test(date) || Number.isNaN(Date.parse(date))) throw new Error(`"${date}" is not a day like 2026-12-30`)

type Answer = { status: number; ok: boolean; body: Buffer }
/** A dropped connection is tried again after a while. When the site asks us to slow down, we wait and then ask only half as often. */
async function ask(url: string): Promise<Answer> {
  for (let attempt = 1; ; attempt++) {
    try {
      const response = await fetch(url, { headers: { 'User-Agent': 'openptcg/0.1' }, signal: AbortSignal.timeout(300_000) })
      if (response.status === 429 && attempt < 4) {
        console.log(`Asked to slow down at ${new Date().toLocaleTimeString()}. Waiting 15 minutes`)
        pause *= 2
        await sleep(15 * MINUTE)
        continue
      }
      return { status: response.status, ok: response.ok, body: Buffer.from(await response.arrayBuffer()) }
    } catch (error) {
      if (attempt === 8) throw error
      await sleep(attempt * 10_000)
    }
  }
}

/** The file of one day, downloaded only if it is not here yet. Nothing if the site has no such day. */
async function archiveOf(date: string): Promise<string | undefined> {
  const file = join(archives, `${date}.7z`)
  if (existsSync(file)) return file
  await sleep(pause)
  const response = await ask(`https://tcgcsv.com/archive/tcgplayer/prices-${date}.ppmd.7z`)
  if (response.status === 404 || response.status === 403) return undefined
  if (!response.ok) throw new Error(`${response.status} for ${date}`)
  await writeFile(`${file}.part`, response.body)
  await rename(`${file}.part`, file)
  return file
}

function readRows(text: string): Price[] {
  const { results } = JSON.parse(text) as { results: { productId: number; subTypeName: string; marketPrice: unknown }[] }
  return results.flatMap(({ productId, subTypeName, marketPrice }) => (typeof marketPrice === 'number' && marketPrice > 0 && wanted.has(productId) ? [{ product: productId, kind: priceType(subTypeName), price: marketPrice }] : []))
}

async function readDay(date: string, file: string): Promise<Price[]> {
  const folder = await mkdtemp(join(tmpdir(), 'openptcg-history-'))
  try {
    await run(sevenZip, ['x', '-y', '-bd', `-o${folder}`, file, `${date}/${POKEMON}/*`])
    const groups = join(folder, date, POKEMON)
    return (await Promise.all((await readdir(groups)).map(async (group) => readRows(await readFile(join(groups, group, 'prices'), 'utf8'))))).flat()
  } finally { await rm(folder, { recursive: true, force: true }) }
}

const wanted = new Set(Object.values((await loadStore('original')).links).flatMap((link) => link.tp ?? []))
await mkdir(pricesDir, { recursive: true })
await mkdir(archives, { recursive: true })
const history = openHistory(fileURLToPath(new URL('history.db', pricesDir)))
const dates = Array.from({ length: Math.floor((Date.parse(last) - Date.parse(first)) / DAY) + 1 }, (_, i) => new Date(Date.parse(first) + i * DAY).toISOString().slice(0, 10))
const missing: string[] = []

for (const [month, inMonth] of Map.groupBy(dates, (date) => date.slice(0, 7))) {
  const days = new Map<string, Price[]>()
  for (const date of inMonth) {
    const name = date.replaceAll('-', '/')
    if (history.has('tcgplayer', name)) continue
    const file = await archiveOf(date), prices = file && (await readDay(date, file))
    // Hardly any prices means a broken archive, not a day on which nothing was for sale.
    if (!prices || prices.length < 1000) missing.push(date)
    else days.set(name, prices)
  }
  if (!days.size) continue
  await history.save('tcgplayer', days)
  console.log(`${month}: ${days.size} days, ${[...days.values()].reduce((sum, prices) => sum + prices.length, 0)} prices`)
}
history.close()
if (missing.length) console.log(`No usable archive for: ${missing.join(', ')}`)
