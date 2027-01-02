// For each field: its different values in ICU's order, and all kanji in ICU's order. Usage: node fields.mjs <api folder> <out folder>
import { pathToFileURL } from 'node:url'
import { writeFileSync } from 'node:fs'
const src = (f) => import(pathToFileURL(process.argv[2] + '/src/' + f).href), out = process.argv[3]
const { foldInput } = await src('query.ts'), { compareReady } = await src('store.ts'), { loadStore, loadJapanese } = await src('load.ts')
const fields = {}
for (const [n, s] of [['en', await loadStore('original')], ['ja', await loadJapanese()]]) {
  const walk = (path, v) => { if (Array.isArray(v)) v.forEach((x) => walk(path, x)); else if (v && typeof v === 'object') Object.entries(v).forEach(([k, x]) => walk(path + '.' + k, x)); else if (typeof v === 'string') (fields[path] ??= new Set()).add(foldInput(v)) }
  s.cards.forEach((c) => walk(n, c))
}
writeFileSync(out + '/fields.json', JSON.stringify(Object.fromEntries(Object.entries(fields).map(([k, v]) => { const l = [...v].sort(compareReady); return [k, l.map((s, i) => [s, i && compareReady(l[i - 1], s) === 0 ? 1 : 0])] }))))
const collator = new Intl.Collator('en'), han = []
for (let n = 0x4e00; n <= 0x9fff; n++) han.push(String.fromCodePoint(n))
const sorted = [...han].sort(collator.compare)
writeFileSync(out + '/han.json', JSON.stringify(sorted.join('')))
console.log('kanji not in code order:', sorted.filter((c, i) => c !== han[i]).length, 'of', han.length)
