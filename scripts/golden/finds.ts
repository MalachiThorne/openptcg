/**
 * Writes what today's code finds, for internal/search to compare with. Nothing of it is kept in git, because it changes with every new card.
 * Usage: node scripts/golden/finds.ts made-up 20 3    the searches of searches.ts: of each 20 only the one at place 3. "1 0" is all of them, which takes three minutes
 *        node scripts/golden/finds.ts real 20 3       those that compare.ts makes from what the cards say, and its fixed list
 *        node scripts/golden/finds.ts crowd           200 searches of each kind that visitors ask for (load/crowd.js), and of some that need more work
 *        node scripts/golden/finds.ts speed '^300'    only the kinds that fit, or all without it: how long Node needs for these, to compare with: go test -run xxx -bench Find ./internal/search
 * Each line has the list, the search, and then how many fit, a checksum of their places in the list, and the first 20 IDs. Or why it is refused.
 */
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'

// A busy computer must not turn into another result. This is read while the files below are loaded.
process.env.MAX_SEARCH_MS = '0'
const { createApp } = await import('../../src/app.ts')
const { loadJapanese, loadStore } = await import('../../src/load.ts')
const { find } = await import('../../src/lookup.ts')
const { parseQuery, QueryError } = await import('../../src/query.ts')
// @ts-expect-error k6 reads this file too, and it knows no types.
const { kindsOf } = await import('../../load/crowd.js')
const { allQuestions } = await import('../compare-questions.ts')

const [what, every, place] = [process.argv[2], Number(process.argv[3] ?? 1), Number(process.argv[4] ?? 0)]
const english = await loadStore('original'), japanese = await loadJapanese()
const LISTS: Record<string, readonly { id: string }[]> = { '/v2/cards': english.cardsByNumber, '/v2/sets': english.sets, '/ja/v2/cards': japanese.cardsByNumber, '/ja/v2/sets': japanese.sets }

async function searches(): Promise<[list: string, q: string][]> {
  if (what === 'made-up') {
    const all = execFileSync(process.execPath, [fileURLToPath(new URL('searches.ts', import.meta.url))], { encoding: 'utf8', maxBuffer: 100 * 1024 * 1024 }).trim().split('\n')
    return all.filter((_, i) => i % every === place).map((line) => JSON.parse(line) as [string, { refused?: string }]).filter(([, tree]) => tree.refused === undefined).flatMap(([q]) => [['/v2/cards', q], ['/ja/v2/cards', q]])
  }
  const app = createApp(() => english, undefined, japanese), found = new Map<string, [string, string]>()
  for (const question of await allQuestions(async (path) => (await app(new Request(`http://localhost${path}`))).json())) {
    if (question.kind !== 'usual' || question.method !== 'GET' || !URL.canParse(question.path, 'http://localhost')) continue
    const { pathname, searchParams } = new URL(question.path, 'http://localhost'), q = searchParams.get('q')?.trim()
    if (q && q !== '*' && q !== '*:*' && pathname in LISTS) found.set(`${pathname} ${q}`, [pathname, q])
  }
  return [...found.values()].filter((_, i) => i % every === place)
}

/** The same searches each time, as load/crowd.js writes them for the cards there are now. */
function crowd(): [kind: string, list: string, q: string][] {
  let seed = 20270102
  const random = Math.random, asked: [string, string, string][] = []
  Math.random = () => (seed = (seed * 48271) % 2147483647) / 2147483647
  const mixed = <T>(list: readonly T[]): T[] => list.map((item) => [Math.random(), item] as const).sort(([a], [b]) => a - b).map(([, item]) => item)
  const names = mixed([...new Set(english.cards.map(({ name }) => name))]), ids = mixed(english.cards.map(({ id }) => id))
  for (const [, kind, address] of kindsOf({ cards: ids, names, sets: mixed(english.sets), jaCards: mixed(japanese.cards.map(({ id }) => id)), jaSets: mixed(japanese.sets) })) {
    for (let tries = 0, got = 0; got < 200 && tries < 2000; tries++) {
      const { pathname, searchParams } = new URL(address(), 'http://localhost'), q = searchParams.get('q')
      if (q) { asked.push([kind, pathname, q]); got++ }
    }
  }
  Math.random = random
  /** Different words of three letters, which no card has. */
  const words = Array.from({ length: 300 }, (_, i) => String.fromCharCode(97 + (i % 26), 97 + (Math.floor(i / 26) % 26), 113))
  const more: Record<string, string[]> = {
    'a deck': Array.from({ length: 200 }, (_, i) => ids.slice(i * 60, i * 60 + 60).map((id) => `id:${id}`).join(' OR ')),
    'begins with': names.slice(0, 200).map((name) => `name:${name.replace(/[^A-Za-z]/g, '').slice(0, 4) || 'mew'}*`),
    'text of an attack': ['coin', 'discard', 'asleep', '"flip a coin"', 'bench', 'poisoned', 'paralyzed'].map((word) => `attacks.text:${word}`),
    'part of a text': ['*energy*', '*shuffle*', '*damage counter*'].map((word) => `attacks.text:"${word}"`),
    // Nobody searches like this, unless to keep the server busy.
    '50 spans': [words.slice(0, 50).map((word) => `attacks.text:<!${word}`).join(' OR ')],
    '300 spans': [words.map((word) => `attacks.text:<!${word}`).join(' OR ')],
    '300 phrases': [words.map((word) => `attacks.text:"flip ${word}"`).join(' OR ')],
    '300 phrases of known words': [words.map((_, i) => `attacks.text:"${['coin', 'damage', 'your', 'the'][i % 4]} flip"`).join(' OR ')],
    '300 wildcards': [words.map((word) => `attacks.text:"*${word}*"`).join(' OR ')],
    'all but one type': ['fire', 'water', 'grass', 'metal'].map((type) => `-types:${type}`),
    'since a day': ['2020', '2021/05', '2024/03/22'].map((day) => `set.releaseDate:>=${day}`),
  }
  return [...asked, ...Object.entries(more).flatMap(([kind, all]) => all.map((q): [string, string, string] => [kind, '/v2/cards', q]))]
}

const placeOf = new Map(Object.values(LISTS).flatMap((items) => items.map((item, i) => [item, i] as const))), lines: string[] = []
if (what === 'speed') {
  const kinds = Map.groupBy(crowd().filter(([kind]) => new RegExp(process.argv[3] ?? '').test(kind)), ([kind]) => kind)
  // The first rounds also make the word lists, and Node is still finding out how to run fast.
  for (let round = -2; round <= 8; round++) for (const [kind, all] of kinds) {
    const queries = all.map(([, list, q]) => [LISTS[list]!, parseQuery(q)] as const), started = performance.now()
    let hits = 0, runs = 0
    for (; performance.now() - started < 120; runs++) { hits = 0; for (const [items, query] of queries) hits += find(items, query).length }
    if (round > 0) lines.push(JSON.stringify([kind, round, Math.round((performance.now() - started) / runs / all.length * 1e6), 'ns', hits, 'cards']))
  }
} else if (what === 'crowd') for (const search of crowd()) lines.push(JSON.stringify(search))
else for (const [list, q] of await searches()) {
  const items = LISTS[list]!
  try {
    const found = find(items, parseQuery(q)), places = Int32Array.from(found, (item) => placeOf.get(item)!)
    lines.push(JSON.stringify([list, q, places.length, createHash('sha1').update(places).digest('hex'), found.slice(0, 20).map(({ id }) => id)]))
  } catch (error) {
    if (!(error instanceof QueryError)) throw error
    lines.push(JSON.stringify([list, q, error.message]))
  }
}
process.stdout.write(`${lines.join('\n')}\n`)
