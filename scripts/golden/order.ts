/**
 * Writes the order that today's code gives to text, for internal/text to sort by and to compare with.
 * Usage: node scripts/golden/order.ts          writes internal/text/kanji.txt again
 *        node scripts/golden/order.ts kanji    prints it
 *        node scripts/golden/order.ts fields   prints every field of the cards with its values in order. Not kept in git: the texts belong to others, and change with every new card
 *        node scripts/golden/order.ts names    prints the folded name of every card
 *        node scripts/golden/order.ts speed    how long Node needs to sort all names, to compare with: go test -run xxx -bench Sort ./internal/text
 */
import { writeFileSync } from 'node:fs'
import { loadJapanese, loadStore } from '../../src/load.ts'
import { foldInput } from '../../src/query.ts'
import { compare, compareReady } from '../../src/store.ts'

/** All kanji below U+10000, in order. They are sorted by their parts and strokes, by rules that are newer than those in Go's library. Neighbours with following numbers share a line. */
function* kanji(): Iterable<string> {
  const all: number[] = []
  for (let n = 0; n < 0x10000; n++) if (/\p{Unified_Ideograph}/u.test(String.fromCharCode(n))) all.push(n)
  all.sort((a, b) => compareReady(String.fromCharCode(a), String.fromCharCode(b)))
  const hex = (n: number) => n.toString(16).toUpperCase()
  for (let i = 0, first = 0; i < all.length; i++) {
    if (all[i + 1] === all[i]! + 1) continue
    yield hex(all[first]!) + (first === i ? '' : `-${hex(all[i]!)}`)
    first = i + 1
  }
}

/** What cards have rarely or not yet: long numbers, zeros in front, quotes, and every kanji next to other letters. */
function* madeUp(): Iterable<string> {
  const numbers = ['0', '00', '1', '01', '9', '10', '99', '100', '０１', '９', '１０', ...[8, 9, 10, 17, 18, 19, 27, 100].flatMap((digits) => ['1'.repeat(digits), '9'.repeat(digits), `0${'9'.repeat(digits)}`])]
  for (const number of numbers) yield* [number, `a${number}`, `a ${number}`, `${number}a`, `${number}-2`, `a${number}.10`, `2023/09/22 ${number}:00`]
  for (const quote of ['"', '“', '”']) yield* [quote, `${quote}a${quote}`, `${quote}b`, `a${quote}`, `${quote}が`, `${quote}カ`, `${quote}ａ`, `${quote}1`]
  for (const line of kanji()) yield* [line.slice(0, 4), line.slice(-4)].map((hex) => String.fromCharCode(parseInt(hex, 16)))
  yield* ['', ' ', 'a', 'ａ', 'か', 'カ', 'ガ', 'が', 'カー', 'カア', 'ん', '々', '〇', '〇〇', '〇1', '①', '②', '⑩', 'a①', 'a②', 'x²', 'x2', 'x3', '½', '一1', '一01', '가', '★', '◆']
}

/** The different folded values of each field, by its path, such as "ja.attacks.name". "everything" has the texts of all fields, also those of the sets. */
async function values(): Promise<Map<string, Set<string>>> {
  const found = new Map<string, Set<string>>(), everything = new Set<string>()
  const collect = (path: string, value: unknown) => {
    if (typeof value === 'string') {
      const folded = foldInput(value)
      if (!found.has(path)) found.set(path, new Set())
      found.get(path)!.add(folded)
      everything.add(folded)
    } else if (Array.isArray(value)) value.forEach((item) => collect(path, item))
    else if (value && typeof value === 'object') for (const [key, inner] of Object.entries(value)) collect(`${path}.${key}`, inner)
  }
  for (const [language, store] of [['en', await loadStore('original')], ['ja', await loadJapanese()]] as const) {
    for (const card of store.cards) collect(language, card)
    for (const set of store.sets) collect(`${language}.set`, set)
  }
  return found.set('everything', everything).set('made up', new Set(madeUp()))
}
/** One line for each field: its name, then its values, as JSON. Values that count as equal are in a list of their own. */
async function* fields(): AsyncIterable<string> {
  for (const [name, set] of await values()) {
    const groups: string[][] = []
    for (const value of [...set].sort(compareReady)) {
      const last = groups.at(-1)
      if (last && compareReady(last[0]!, value) === 0) last.push(value)
      else groups.push([value])
    }
    yield JSON.stringify([name, ...groups])
  }
}
const allNames = async () => [...(await loadStore('original')).cards, ...(await loadJapanese()).cards].map((card) => card.name)
async function* speed(): AsyncIterable<string> {
  const names = await allNames()
  // The first round also folds the names, which are remembered from then on.
  for (let round = 1; round <= 8; round++) {
    const started = performance.now()
    names.toSorted(compare)
    yield `Round ${round}: ${(performance.now() - started).toFixed(1)} ms for ${names.length} names`
  }
}

const WHAT: Record<string, () => Iterable<string> | AsyncIterable<string>> = { kanji, fields, names: async function* () { yield* (await allNames()).map(foldInput) }, speed }
async function write(what: string): Promise<string> {
  const lines = []
  for await (const line of WHAT[what]!()) lines.push(line)
  return lines.join('\n') + '\n'
}
const asked = process.argv[2]
if (asked === undefined) writeFileSync(new URL('../../internal/text/kanji.txt', import.meta.url), await write('kanji'))
else if (asked in WHAT) process.stdout.write(await write(asked))
else throw new Error(`Say what to print: ${Object.keys(WHAT).join(', ')}`)
