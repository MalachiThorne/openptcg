// Facts about the real card data: key orders, unknown fields, odd characters, number forms. Usage: node shape.mjs <api folder>
import { pathToFileURL } from 'node:url'
const src = (f) => import(pathToFileURL(process.argv[2] + '/src/' + f).href)
const { loadStore, loadJapanese, loadCards } = await src('load.ts')
const { applyPrices, readSaved } = await src('prices.ts')
const { readFileSync } = await import('node:fs')
const en = await loadStore('original'), ja = await loadJapanese()
if (process.argv[3]) applyPrices(en, readSaved(readFileSync(process.argv[3], 'utf8')), 'http://localhost:3000')
const orders = new Map(), odd = new Map(), numbers = new Set()
const note = (path, v) => {
  if (Array.isArray(v)) return v.forEach((x) => note(path + '[]', x))
  if (v && typeof v === 'object') {
    const k = Object.keys(v).join(','); const m = orders.get(path) ?? new Map(); orders.set(path, m); m.set(k, (m.get(k) ?? 0) + 1)
    for (const [a, b] of Object.entries(v)) note(path + '.' + a, b); return }
  if (typeof v === 'number') { if (!Number.isInteger(v) || v < 0 || v > 1e9 || Object.is(v, -0)) numbers.add(String(v).includes('e') || v < 0 ? 'ODD ' + v : 'fraction'); return }
  if (v === null) { odd.set('null at ' + path, (odd.get('null at ' + path) ?? 0) + 1); return }
  if (typeof v === 'boolean') { odd.set('bool at ' + path, 1); return }
  for (const c of v) { const n = c.codePointAt(0); const why = n < 32 ? 'control' : n > 0xffff ? 'astral' : n === 0x2028 || n === 0x2029 ? 'line separator' : '<>&'.includes(c) ? 'html ' + c : n >= 0xd800 && n < 0xe000 ? 'LONE SURROGATE' : n === 0xfffd ? 'replacement' : n >= 0xff01 && n <= 0xffef ? 'full/half width' : n===0xa0||n===0x3000||n===0xfeff||n===0x200b?'odd space '+n.toString(16):null
    if (why) { const key = why + ' at ' + path; odd.set(key, (odd.get(key) ?? 0) + 1) } }
  if (v !== v.normalize('NFC')) odd.set('not NFC at ' + path, (odd.get('not NFC at ' + path) ?? 0) + 1)
  if (v !== v.trim()) odd.set('outer space at ' + path, (odd.get('outer space at ' + path) ?? 0) + 1)
}
for (const [n, s] of [['en', en], ['ja', ja]]) { s.cards.forEach((c) => { const { set, ...rest } = c; note(n + 'card', rest) }); s.sets.forEach((x) => note(n + 'set', x)); console.log(n, s.cards.length, 'cards', s.sets.length, 'sets') }
for (const [p, m] of orders) console.log(p, m.size, 'key orders', m.size <= 6 ? JSON.stringify([...m]) : JSON.stringify([...m].slice(0, 3)))
console.log([...odd]); console.log([...numbers])
