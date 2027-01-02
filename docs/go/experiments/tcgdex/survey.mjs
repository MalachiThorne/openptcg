// What the TypeScript files of TCGdex consist of, and what today's reader makes of each. Usage: node survey.mjs <openptcg folder> <out folder>
// Reads only. Writes golden.jsonl (one line for each file: path, value or error) and sets-en.json, sets-ja.json.
import { readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'
const [repo, out] = process.argv.slice(2), ts = createRequire(pathToFileURL(repo + '/package.json'))('typescript')
const { parseSource, loadTcgdex } = await import(pathToFileURL(repo + '/scripts/tcgdex.ts'))
const clone = repo + '/data/tcgdex/', kinds = {}, outside = {}, lines = []
const files = ['data', 'data-asia'].flatMap((d) => readdirSync(clone + d, { recursive: true }).map((f) => `${d}/${f}`.replaceAll('\\', '/'))).filter((f) => f.endsWith('.ts')).sort()
let bytes = 0, syntax = 0, bom = 0, t = 0
for (const f of files) {
  const text = readFileSync(clone + f, 'utf8'); bytes += Buffer.byteLength(text); if (text[0] === '\uFEFF') bom++
  const source = ts.createSourceFile(f, text, ts.ScriptTarget.Latest, true); if (source.parseDiagnostics.length) { syntax++; console.log('syntax', f, source.parseDiagnostics[0].messageText) }
  for (const s of source.statements) outside[ts.SyntaxKind[s.kind]] = (outside[ts.SyntaxKind[s.kind]] ?? 0) + 1
  const seen = new Set(), walk = (n) => { seen.add(ts.SyntaxKind[n.kind]); ts.forEachChild(n, walk) }
  const first = source.statements.find(ts.isVariableStatement)?.declarationList.declarations[0].initializer; if (first) walk(first)
  for (const k of seen) kinds[k] = (kinds[k] ?? 0) + 1
  const start = performance.now(); let line
  try { line = JSON.stringify([f, parseSource(text, f)]) } catch (e) { line = JSON.stringify([f, { error: e.message }]); console.log('refused', e.message.slice(0, 200)) }
  t += performance.now() - start; lines.push(line)
}
writeFileSync(out + '/golden.jsonl', lines.join('\n') + '\n')
for (const l of ['en', 'ja']) { const sets = await loadTcgdex(repo + '/data/tcgdex', l); writeFileSync(`${out}/sets-${l}.json`, JSON.stringify(sets)); console.log(l, sets.length, 'sets', sets.reduce((n, s) => n + s.cards.length, 0), 'cards') }
console.log(files.length, 'files', bytes, 'bytes', bom, 'BOM', syntax, 'with syntax errors; parse', Math.round(t), 'ms'); console.log('statements', outside); console.log('inside the value, files that have each kind', kinds)
