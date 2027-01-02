// Medians and ranges of the three runs in out/kinds.txt, as a table.
import { readFileSync } from 'node:fs'
const rows = readFileSync(new URL('out/kinds.txt', import.meta.url), 'utf8').trim().split('\n').map(JSON.parse), by = Map.groupBy(rows, (r) => r.name)
const s = (list, key, digits) => { const v = list.map((r) => r[key]).sort((a, b) => a - b).map((n) => n.toFixed(digits)); return `${v[1]} (${v[0]}-${v.at(-1)})` }
for (const [name, list] of by) {
  const a = list.filter((r) => !r.kept), b = list.filter((r) => r.kept)
  console.log(`| ${name} | ${a[0].kb} | ${s(a, 'workMs', 2)} | ${s(a, 'perSecond', 0)} | ${s(b, 'workMs', 2)} | ${s(b, 'perSecond', 0)} | |`)
}
console.error('wrong answers', rows.reduce((n, r) => n + r.bad, 0), 'load', rows[0].load, rows.at(-1).load, 'runs', by.get('card').length)
