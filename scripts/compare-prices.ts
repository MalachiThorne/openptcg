/**
 * Fills two folders with the same prices, for the two servers of scripts/compare.ts. Your own data/ is only read.
 * Usage: node scripts/compare-prices.ts <folder> <folder>
 * Each gets today's prices and the past ones from data/. Cardmarket has no archive, so a young history.db lacks that shop, and then half of what past prices do would go uncompared.
 * So today's prices of Cardmarket also go into a few made-up days, which reach over the end of a month and of a year.
 */
import { copyFile, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { openHistory } from '../src/history.ts'
import type { Prices } from '../src/prices.ts'
import { zoneWithAnotherDay } from './compare.ts'

const folders = process.argv.slice(2).map((folder) => resolve(folder))
if (folders.length !== 2 || folders[0] === folders[1]) throw new Error('Usage: node scripts/compare-prices.ts <folder> <folder>. Each server needs one of its own')
const data = new URL('../data/', import.meta.url), file = (name: string) => new URL(name, data)
const { tcgplayer, cardmarket } = JSON.parse(await readFile(file('prices.json'), 'utf8')) as Prices
if (!tcgplayer || !cardmarket) throw new Error('data/prices.json needs prices from both shops. Start the server once with PRICES=on')
const ago = (days: number) => new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString().slice(0, 10).replaceAll('-', '/')
/** /health calls prices stale after three days. TCGplayer's are on the one side of that day and Cardmarket's on the other. */
const prices = JSON.stringify({ tcgplayer: { ...tcgplayer, updatedAt: ago(3) }, cardmarket: { ...cardmarket, updatedAt: ago(2) } })

const [first, second] = folders as [string, string]
for (const folder of folders) {
  await mkdir(folder, { recursive: true })
  await writeFile(join(folder, 'prices.json'), prices)
  for (const end of ['', '-wal', '-shm']) await rm(join(folder, `history.db${end}`), { force: true })
}
// A server may be writing into the file right now. SQLite itself makes a whole copy of it, and a plain copy of the file could miss the last days.
const own = new DatabaseSync(file('history.db'), { readOnly: true })
own.prepare('VACUUM INTO ?').run(join(first, 'history.db'))
own.close()
const history = openHistory(join(first, 'history.db')), year = new Date().getUTCFullYear() - 1
for (const day of [`${year - 1}/12/31`, `${year}/01/01`, `${year}/02/28`, `${year}/03/01`, ago(8), ago(7), ago(1), ago(0)]) await history.saveToday({ cardmarket: { ...cardmarket, updatedAt: day } })
history.close()
await copyFile(join(first, 'history.db'), join(second, 'history.db'))
console.log(`Ready. Start the two servers with PRICES_DIR=${first} and PRICES_DIR=${second}, and them and the comparison with TZ=${zoneWithAnotherDay()}, where it is another day than in UTC for the next hour`)
