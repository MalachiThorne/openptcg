// js.mjs dump <db> : a fingerprint of everything in it, read through history.ts.  js.mjs write <db> <shop> <first product> <days>
import { pathToFileURL } from 'node:url'
import { createHash } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
const [api, what, file, shop, first, days] = process.argv.slice(2)
const { openHistory } = await import(pathToFileURL(api + '/src/history.ts').href)
if (what === 'write') {
  const h = openHistory(file)
  for (let d = 1; d <= Number(days); d++) await h.save(shop, new Map([[`2031/01/${String(d).padStart(2, '0')}`, Array.from({ length: 2500 }, (_, i) => ({ product: Number(first) + i, kind: 'holofoil', price: d + i / 100 }))]]))
  h.close(); console.log('node wrote', days, 'days')
} else {
  const db = new DatabaseSync(file, { readOnly: true }), sum = createHash('sha256'); let rows = 0
  for (const r of db.prepare('SELECT product, shop, kind, month, cents FROM price ORDER BY product, shop, kind, month').iterate()) { rows++; sum.update(`${r.product}|${r.shop}|${r.kind}|${r.month}|${Buffer.from(r.cents).toString('hex')}\n`) }
  console.log('node', rows, sum.digest('hex').slice(0, 16), db.prepare('PRAGMA integrity_check').get().integrity_check, db.prepare('PRAGMA journal_mode').get().journal_mode, db.prepare('PRAGMA user_version').get().user_version)
}
