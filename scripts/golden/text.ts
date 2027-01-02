/**
 * Writes what today's code makes of letters, words and typed numbers, for the Go tests in internal/text to compare with.
 * Usage: node scripts/golden/text.ts                      writes the files in internal/text/testdata again
 *        node scripts/golden/text.ts characters|numbers   prints one of them
 *        node scripts/golden/text.ts texts                prints every text on a card. Not kept in git: 20 MB that belong to others, and new cards would change it every week
 *        node scripts/golden/text.ts speed                how long Node needs to fold all those texts, to compare with: go test -bench Fold ./internal/text
 */
import { writeFileSync } from 'node:fs'
import { loadJapanese, loadStore } from '../../src/load.ts'
import { foldInput, wordsOf } from '../../src/query.ts'

const hex = (n: number) => n.toString(16).toUpperCase()
const points = (text: string) => [...text].map((c) => c.codePointAt(0)!)

/** What a character does besides being folded, as 10 digits. */
function traits(c: string): string {
  // How many words there are with a letter of each kind before it, and alone. This says which kind it is itself.
  const words = ['aア', 'ア', 'あ', '漢', 'a', ''].map((before) => wordsOf(before + c).length)
  // The Greek Σ has another small form at the end of a word, so each character either ends a word, goes on with it, or is not looked at.
  const last = (text: string) => (foldInput(text).includes('ς') ? 1 : 0)
  return [...words, last(`aΣ${c}`), last(`aΣ${c}a`), last(`${c}Σ`), /\s/.test(c) ? 1 : 0].join('')
}

/** All 1,112,064 characters. Neighbours that behave alike share a line, and what is not named stays as it is. */
function* characters(): Iterable<string> {
  const all = function* (): Iterable<number> { for (let n = 0; n <= 0x10ffff; n++) if (n < 0xd800 || n > 0xdfff) yield n }
  const groups = function* (of: (n: number, c: string) => string): Iterable<string> {
    let first = -1, last = -1, same = ''
    const line = () => `${hex(first)}${last === first ? '' : `-${hex(last)}`} ${same}`
    for (const n of all()) {
      const what = of(n, String.fromCodePoint(n))
      if (what !== same || n !== last + 1) { if (same) yield line(); first = n; same = what }
      last = n
    }
    if (same) yield line()
  }
  yield '# Folded: "gone", or how much is added to its number, or the characters it becomes'
  yield* groups((n, c) => {
    const folded = points(foldInput(c))
    return folded.length === 0 ? 'gone' : folded.length > 1 ? folded.map(hex).join(' ') : folded[0] === n ? '' : `${folded[0]! > n ? '+' : ''}${folded[0]! - n}`
  })
  yield '# Words, the Greek Σ and spaces: see traits() in scripts/golden/text.ts'
  yield* groups((_, c) => traits(c))
}

/** What a visitor can type in a range or as a page of /v1, as JSON, and the 64 bits of the number that it is for JavaScript. */
const TYPED = [
  '', ' ', '1', '01', '+5', '-5', '1e2', '1e', '.5', '5.', '.', '0x10', '0x', '0b11', '0o17', '0xg', '1_000', 'inf', 'infinity', 'Infinity', '-Infinity', '+Infinity', 'nan', 'NaN', ' 7 ',
  '\u00a07', '\ufeff7', '\u00857', '1e400', '-0', '0x1p4', '١', '１', '1,5', '1e-400', '-0x10', '00', '1 2', '1\n',
  // Up to here they are those of docs/go/experiments/jsonx/js.mjs.
  '+', '-', '+-1', '--1', 'e1', '.e1', '1.e1', '1.5e+3', '1.5E-3', '1e+', '1e1.5', '1.2.3', '-.5', '+.5e1', '-1e400', '0e999999999999999999999', '1e999999999999999999999', '1e-999999999999999999999',
  '0X1f', '0B2', '0O8', '0B', '0x1.8', '0x+1', '0x-1', '0x 1', '0x1_0', '+0x1', '0x20000000000001', '0x20000000000003', '0x1fffffffffffff8', `0x${'f'.repeat(300)}`, `0b1${'0'.repeat(52)}11`,
  '9007199254740993', '9007199254740992.9999999999999999999999999', '123456789012345678901234567890', `0.${'0'.repeat(400)}1`, '4.9e-324', '2.4e-324', '1.7976931348623159e308',
  'Infinity1', 'INFINITY', '+-Infinity', 'Infinity ', '\t\v\f\r\n 8\u2028\u2029\u3000', '\u180e8', '\u200b8', '8\0', '½', '1n', 'true', 'null',
]
function* numbers(): Iterable<string> {
  const view = new DataView(new ArrayBuffer(8))
  for (const text of TYPED) { view.setFloat64(0, Number(text)); yield `${JSON.stringify(text)} ${view.getBigUint64(0).toString(16).padStart(16, '0')}` }
}

/** Each different text on a card or set. */
async function everyText(): Promise<Set<string>> {
  const found = new Set<string>()
  const collect = (value: unknown) => { if (typeof value === 'string') found.add(value); else if (value && typeof value === 'object') Object.values(value).forEach(collect) }
  for (const store of [await loadStore('original'), await loadJapanese()]) {
    for (const { images: _, ...card } of store.cards) collect(card)
    store.sets.forEach(collect)
  }
  return found
}
/** Each of them, folded, and its words, as JSON. */
async function* texts(): AsyncIterable<string> {
  for (const text of await everyText()) { const folded = foldInput(text); yield JSON.stringify([text, folded, ...wordsOf(folded)]) }
}
async function* speed(): AsyncIterable<string> {
  const all = await everyText()
  for (let round = 1; round <= 8; round++) {
    const started = performance.now()
    for (const text of all) foldInput(text)
    yield `Round ${round}: ${(performance.now() - started).toFixed(1)} ms for ${all.size} texts`
  }
}

const WHAT: Record<string, () => Iterable<string> | AsyncIterable<string>> = { characters, numbers, texts, speed }
async function write(what: string): Promise<string> {
  const lines = []
  for await (const line of WHAT[what]!()) lines.push(line)
  return lines.join('\n') + '\n'
}
const asked = process.argv[2]
if (asked === undefined) for (const what of ['characters', 'numbers']) writeFileSync(new URL(`../../internal/text/testdata/${what}.txt`, import.meta.url), await write(what))
else if (asked in WHAT) process.stdout.write(await write(asked))
else throw new Error(`Say what to print: ${Object.keys(WHAT).join(', ')}`)
