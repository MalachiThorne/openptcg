import { pathToFileURL } from 'node:url'
import { readFileSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
const src = (f) => import(pathToFileURL(process.argv[2] + '/src/' + f).href), out = process.argv[3]
const { loadStore } = await src('load.ts'), { applyPrices, readSaved } = await src('prices.ts')
const en = await loadStore('original'); applyPrices(en, readSaved(readFileSync(process.argv[4], 'utf8')), 'http://localhost:3000')
writeFileSync(out + '/cards.jsonl', en.cards.map((c) => JSON.stringify(c)).join('\n'))
const units = []; for (let i = 0; i < 0x10000; i++) units.push(JSON.stringify(String.fromCharCode(i)))
writeFileSync(out + '/units.json', JSON.stringify(units))
// Numbers as bits, and how JavaScript writes them.
const view = new DataView(new ArrayBuffer(8)), numbers = [], add = (v) => { view.setFloat64(0, v); numbers.push([view.getBigUint64(0).toString(), JSON.stringify(v), String(v)]) }
;[0, -0, 1, 1234.5, 1e20, 1e21, 1.5e21, 1e-6, 1e-7, 123456789012345680000, 0.1 + 0.2, 5e-324, 1.7976931348623157e308, 9007199254740993].forEach(add)
let seed = 1n; for (let i = 0; i < 200000; i++) { seed = (seed * 6364136223846793005n + 1442695040888963407n) & 0xffffffffffffffffn; view.setBigUint64(0, seed); const v = view.getFloat64(0); if (Number.isFinite(v)) add(v) }
for (let i = 0; i < 100000; i++) add(i / 100)
writeFileSync(out + '/numbers.json', JSON.stringify(numbers))
// What Number() makes of text that a visitor can write in a range or in v1's page.
const texts = ['', ' ', '1', '01', '+5', '-5', '1e2', '1e', '.5', '5.', '.', '0x10', '0x', '0b11', '0o17', '0xg', '1_000', 'inf', 'infinity', 'Infinity', '-Infinity', '+Infinity', 'nan', 'NaN', ' 7 ', '\u00a07', '\ufeff7', '\u00857', '1e400', '-0', '0x1p4', '١', '１', '1,5', '1e-400', '-0x10', '00', '1 2', '1\n']
writeFileSync(out + '/texts.json', JSON.stringify(texts.map((t) => [t, String(Number(t))])))
const dates = ['2026-12-30T20:06:05+0000', '2026-12-30T20:06:05Z', '2026-12-30T23:30:00-0500', '2026-12-30', '2026-12-30 20:06:05', 'nonsense', '', '2026-12-30T20:06:05.123+00:00', 'Wed, 30 Dec 2026 20:06:05 GMT']
console.log('dates', dates.map((d) => { try { return `${d} -> ${new Date(d).toISOString().slice(0, 10)}` } catch (e) { return `${d} -> ${e.name}` } }))
