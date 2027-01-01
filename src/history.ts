/**
 * One price per product and day, in a small SQLite file. Off unless HISTORY=on.
 * A row holds one product's month: a whole number of cents for each day, 0 where there is no price. That is about ten times smaller than a row per day.
 */
import { DatabaseSync } from 'node:sqlite'
import { setImmediate as nextTurn } from 'node:timers/promises'
import { brokenTrend, type Prices } from './prices.ts'

export type Shop = 'tcgplayer' | 'cardmarket'
export type Price = { product: number; kind: string; price: number }
export type Point = { date: string; price: number }
const SHOP: Record<Shop, number> = { tcgplayer: 0, cardmarket: 1 }
const DAYS = 31
const AT_ONCE = 1000

/** "2026/12/30" to { month: 202612, day: 30 } */
function split(date: string): { month: number; day: number } {
  const [, year, month, day] = /^(\d{4})\/(\d\d)\/(\d\d)$/.exec(date) ?? []
  if (!year) throw new Error(`"${date}" is not a date like 2026/12/30`)
  return { month: Number(year + month), day: Number(day) }
}

/** What cards sell for at TCGplayer, for each version of the card. */
const tcgplayerPrices = (products: NonNullable<Prices['tcgplayer']>['products']): Price[] =>
  Object.entries(products).flatMap(([product, kinds]) => Object.entries(kinds).flatMap(([kind, { market }]) => (market ? [{ product: Number(product), kind, price: market }] : [])))
/** Cardmarket's trend, under the names the API uses for today's prices. A broken one is left out, because a gap in a chart is better than a wrong price. */
const cardmarketPrices = (products: NonNullable<Prices['cardmarket']>['products']): Price[] =>
  Object.entries(products).flatMap(([product, row]) => [['trendPrice', !brokenTrend(row, '') && row.trend], ['reverseHoloTrend', !brokenTrend(row, '-holo') && row['trend-holo']]].flatMap(([kind, price]) => (typeof kind === 'string' && typeof price === 'number' && price > 0 ? [{ product: Number(product), kind, price }] : [])))

/** Extended codes keep the plain one, which is 5 for "busy", in their last byte. */
const isBusy = (error: unknown) => error instanceof Error && 'errcode' in error && (Number(error.errcode) & 0xff) === 5
/** SQLite waits for a busy file, except in a few steps of opening it. Those fail at once, so they are tried again. */
function open(file: string): DatabaseSync {
  const giveUp = Date.now() + 10_000
  for (;;) {
    const db = new DatabaseSync(file)
    try { prepare(db); return db } catch (error) {
      db.close()
      if (!isBusy(error) || Date.now() > giveUp) throw error
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20)
    }
  }
}
const prepare = (db: DatabaseSync) => db.exec(`PRAGMA busy_timeout = 5000; PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL;
  CREATE TABLE IF NOT EXISTS price (product INTEGER, shop INTEGER, kind TEXT, month INTEGER, cents BLOB NOT NULL, PRIMARY KEY (product, shop, kind, month)) WITHOUT ROWID;
  CREATE TABLE IF NOT EXISTS saved (shop INTEGER, date TEXT, PRIMARY KEY (shop, date)) WITHOUT ROWID;
  CREATE TABLE IF NOT EXISTS lost (shop INTEGER, date TEXT, PRIMARY KEY (shop, date)) WITHOUT ROWID;`)

export type History = ReturnType<typeof openHistory>
/** Throws when the file is damaged, and leaves it as it is. */
export function openHistory(file: string) {
  const db = open(file)
  const find = db.prepare('SELECT cents FROM price WHERE product = ? AND shop = ? AND kind = ? AND month = ?')
  const put = db.prepare('INSERT OR REPLACE INTO price VALUES (?, ?, ?, ?, ?)')
  const range = db.prepare('SELECT kind, month, cents FROM price WHERE product = ? AND shop = ? AND month BETWEEN ? AND ? ORDER BY kind, month')
  const mark = db.prepare('INSERT OR IGNORE INTO saved VALUES (?, ?)')
  const marked = db.prepare('SELECT 1 FROM saved WHERE shop = ? AND date = ?')
  const all = db.prepare('SELECT date FROM saved WHERE shop = ? ORDER BY date')
  const lose = db.prepare('INSERT OR IGNORE INTO lost VALUES (?, ?)')
  const allLost = db.prepare('SELECT date FROM lost WHERE shop = ?')
  const has = (shop: Shop, date: string) => marked.get(SHOP[shop], date) !== undefined

  /** Saves whole days. Works in small steps, so visitors are answered in between. A day that was cut short is saved again next time. */
  async function save(shop: Shop, days: ReadonlyMap<string, readonly Price[]>): Promise<void> {
    const rows = new Map<string, { product: number; kind: string; month: number; cells: { day: number; price: number }[] }>()
    for (const [date, prices] of days) {
      const { month, day } = split(date)
      for (const { product, kind, price } of prices) {
        const key = `${product} ${month} ${kind}`
        const row = rows.get(key) ?? { product, kind, month, cells: [] }
        rows.set(key, row)
        row.cells.push({ day, price })
      }
    }
    const queue = [...rows.values()]
    for (let i = 0; i < queue.length; i += AT_ONCE) {
      // Takes the file for itself from the start. A plain BEGIN fails at once if somebody else writes between our read and our write.
      db.exec('BEGIN IMMEDIATE')
      try {
        for (const { product, kind, month, cells } of queue.slice(i, i + AT_ONCE)) {
          const old = find.get(product, SHOP[shop], kind, month)?.cents
          const cents = old instanceof Uint8Array ? Buffer.from(old) : Buffer.alloc(DAYS * 4)
          for (const { day, price } of cells) cents.writeUInt32LE(Math.round(price * 100), (day - 1) * 4)
          put.run(product, SHOP[shop], kind, month, cents)
        }
        db.exec('COMMIT')
      } catch (error) { db.exec('ROLLBACK'); throw error }
      await nextTurn()
    }
    for (const date of days.keys()) mark.run(SHOP[shop], date)
  }

  return {
    has,
    save,
    /** Every saved day, oldest first. */
    days: (shop: Shop): string[] => all.all(SHOP[shop]).map(({ date }) => String(date)),
    /** Days nobody can get any more, so that they are reported once and not looked for again. */
    lostDays: (shop: Shop): Set<string> => new Set(allLost.all(SHOP[shop]).map(({ date }) => String(date))),
    giveUp(shop: Shop, days: readonly string[]): void { for (const date of days) lose.run(SHOP[shop], date) },
    async saveToday({ tcgplayer, cardmarket }: Prices): Promise<void> {
      if (tcgplayer && !has('tcgplayer', tcgplayer.updatedAt)) await save('tcgplayer', new Map([[tcgplayer.updatedAt, tcgplayerPrices(tcgplayer.products)]]))
      if (cardmarket && !has('cardmarket', cardmarket.updatedAt)) await save('cardmarket', new Map([[cardmarket.updatedAt, cardmarketPrices(cardmarket.products)]]))
    },
    /** Both dates are included. Days without a price are left out. */
    read(shop: Shop, product: number, from: string, to: string): Record<string, Point[]> {
      const found: Record<string, Point[]> = {}
      for (const { kind, month, cents } of range.all(product, SHOP[shop], split(from).month, split(to).month)) {
        if (!(cents instanceof Uint8Array)) continue
        const days = Buffer.from(cents), prefix = String(month).replace(/^(\d{4})/, '$1/')
        for (let day = 1; day <= DAYS; day++) {
          const price = days.readUInt32LE((day - 1) * 4), date = `${prefix}/${String(day).padStart(2, '0')}`
          if (price && date >= from && date <= to) (found[String(kind)] ??= []).push({ date, price: price / 100 })
        }
      }
      return found
    },
    close: () => db.close(),
  }
}
