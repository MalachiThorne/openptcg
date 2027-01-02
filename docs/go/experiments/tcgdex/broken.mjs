// Damages real files in 40,000 ways and records what today's reader makes of them. Usage: node broken.mjs <openptcg folder> <folder>
import { createReadStream, createWriteStream, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'
const [repo, dir] = process.argv.slice(2), ts = createRequire(pathToFileURL(repo + '/package.json'))('typescript')
const { parseSource } = await import(pathToFileURL(repo + '/scripts/tcgdex.ts'))
let seed = 20270101; const random = (n) => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return Math.floor((seed / 2 ** 32) * n) }
const files = readFileSync(dir + '/sources.jsonl', 'utf8').trim().split('\n'), out = createWriteStream(dir + '/broken.jsonl')
const bits = ['{', '}', '[', ']', '(', ')', ',', ':', ';', '"', "'", '`', '+', '-', '.', '0', '010', '1e3', '0x10', '1_000', '\\', '\\u0041', '\\x41', '\\u{1F600}', '\\u{}', '\\0', '${a}', '//', '/*', '*/', '...a', 'run()', 'as const', 'as Card', '!', 'undefined', 'null', 'true', 'set', 'set: Set', 'serie', 'serie: "x"', '__proto__: 1,', '"2": 1, "1": 2,', '5: 1,', 'get a() { return 1 }', 'a() {},', '[a]: 1,', 'new Date()', 'let', 'const b = 1;', '\n', '\r\n', '\u2028', '\u00a0', '\u0085', 'é', '名', '😀', ' ', '"a" + "b"', '1 + 1', '"a" + 1', ',,', '?', '=', '<Card>', 'satisfies Card', '/a/', '1n', '.5', '5.', '--1', '- 1', 'NaN']
let accepted = 0
for (let i = 0; i < 40000; i++) {
  const [path, text] = JSON.parse(files[random(files.length)]); let bad = text
  for (let k = 1 + random(2); k > 0; k--) {
    const at = random(bad.length), way = random(4)
    if (way === 0) bad = bad.slice(0, at) + bad.slice(at + 1 + random(3))
    else if (way === 1) bad = bad.slice(0, at) + bits[random(bits.length)] + bad.slice(at)
    else { const places = [...bad.matchAll(/[,:{\[]\s*/g)], p = places[random(places.length)] ?? { index: at, 0: '' }, end = p.index + p[0].length; bad = way === 2 ? bad.slice(0, end) + bits[random(bits.length)] + bad.slice(end) : bad.slice(0, end) + bits[random(bits.length)] + bad.slice(end).replace(/^[^,\n}\]]*/, '') }
  }
  bad = bad.toWellFormed()
  const syntax = ts.createSourceFile('x.ts', bad, ts.ScriptTarget.Latest, false).parseDiagnostics.length > 0
  let value = null; try { value = JSON.stringify(parseSource(bad, 'x')) ?? null; if (value !== null) accepted++ } catch {}
  out.write(JSON.stringify([bad, value, syntax]) + '\n')
}
out.end(() => console.log('40000 damaged files, today\'s tool accepts', accepted))
