// Writes what today's TypeScript does with text, for the Go program next to it to compare. Usage: node js.mjs <api folder> <out folder>
import { pathToFileURL } from 'node:url'
import { writeFileSync } from 'node:fs'
const src = (f) => import(pathToFileURL(process.argv[2] + '/src/' + f).href), out = process.argv[3]
const { foldInput, wordsOf } = await src('query.ts'), { compareReady } = await src('store.ts'), { loadStore, loadJapanese } = await src('load.ts')
const points = []
for (let n = 0; n <= 0x10ffff; n++) {
  if (n >= 0xd800 && n < 0xe000) continue
  const c = String.fromCodePoint(n)
  // fold alone, fold after a letter (joins and final sigma), and which word class: a letter a, katakana, hiragana and han before it
  const joined = ['aア', 'ア', 'あ', '漢', 'a'].map((p) => wordsOf(p + c).length).join('')
  points.push([n, foldInput(c), foldInput('Σ' + c), joined + wordsOf(c).length, /\s/.test(c) ? 1 : 0])
}
writeFileSync(out + '/points.json', JSON.stringify(points))
const strings = new Set()
const collect = (v) => { if (typeof v === 'string') strings.add(v); else if (v && typeof v === 'object') Object.values(v).forEach(collect) }
for (const s of [await loadStore('original'), await loadJapanese()]) { s.cards.forEach(({ images, ...c }) => collect(c)); s.sets.forEach(collect) }
const all = [...strings]
writeFileSync(out + '/strings.json', JSON.stringify(all.map((s) => [s, foldInput(s), wordsOf(foldInput(s))])))
// Sorted, and whether each one is equal to the one before it.
const folded = [...new Set(all.map(foldInput))].sort(compareReady)
writeFileSync(out + '/sorted.json', JSON.stringify(folded.map((s, i) => [s, i > 0 && compareReady(folded[i - 1], s) === 0 ? 1 : 0])))
const chars = new Set(folded.join('')); console.log(all.length, 'strings', folded.length, 'folded', chars.size, 'different characters')
