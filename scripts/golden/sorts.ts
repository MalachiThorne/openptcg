/**
 * Writes how today's code sorts, cuts into pages and chooses fields, for internal/search to compare with. Nothing of it is kept in git, because it changes with every new card.
 * Usage: node scripts/golden/sorts.ts fields    every field that an item has, in both directions: [list, orderBy, checksum of the places, the first 20 IDs]
 *        node scripts/golden/sorts.ts pages 8 1 of each 8 questions only the one at place 1; "1 0" is all of them. What compare.ts asks with a page, an order or chosen fields: [list, one ID or null, the parameters, checksum of the answer, its beginning]
 *        node scripts/golden/sorts.ts speed     how long it takes to sort all English cards: [by what, round, milliseconds]
 */
import { createHash } from 'node:crypto'

// A busy computer must not turn into another result. This is read while the files below are loaded.
process.env.MAX_SEARCH_MS = '0'
const { createApp } = await import('../../src/app.ts')
const { loadJapanese, loadStore } = await import('../../src/load.ts')
const { allQuestions } = await import('../compare-questions.ts')

const what = process.argv[2], lines: string[] = [], sha1 = (content: string | Int32Array) => createHash('sha1').update(content).digest('hex')
const english = await loadStore('original'), japanese = await loadJapanese()

/** A list that shows all of what was sorted. An answer has only one page of it. */
let whole: { id: string }[] = []
class Shown extends Array { override slice() { whole = this; return [] } }
const shown = (items: readonly object[]) => Shown.from(items) as never

if (what === 'pages') {
  const [every, place] = [Number(process.argv[3] ?? 1), Number(process.argv[4] ?? 0)]
  const app = createApp(() => english, undefined, japanese), asked = new Map<string, RegExpExecArray>()
  const get = (path: string) => app(new Request(`http://localhost${path}`))
  for (const question of await allQuestions(async (path) => (await get(path)).json())) {
    // What only sorts is left out, because "fields" has all of it.
    if (question.kind !== 'usual' || question.method !== 'GET') continue
    const { path } = question
    if (!URL.canParse(path, 'http://localhost') || !/[?&](orderBy|page|pageSize|select)=/.test(path) || /\?orderBy=[^&]+&select=id&pageSize=\d+&page=\d+$/.test(path)) continue
    const parts = /^((?:\/ja)?\/v2\/(?:cards|sets))(?:\/([^/]+))?$/.exec(new URL(path, 'http://localhost').pathname)
    if (parts) asked.set(path, parts)
  }
  for (const [path, [, list, id]] of [...asked].filter((_, i) => i % every === place)) {
    const url = new URL(path, 'http://localhost'), answer = await get(path)
    // For a single card, only the address can be wrong, and reading that is not the work of internal/search.
    if (id !== undefined && answer.status !== 200) continue
    const text = answer.status === 200 ? await answer.text() : 'refused'
    lines.push(JSON.stringify([list, id === undefined ? null : decodeURIComponent(id), Object.fromEntries(['q', 'orderBy', 'page', 'pageSize', 'select'].map((name) => [name, url.searchParams.get(name) ?? ''])), sha1(text), text.slice(0, 300)]))
  }
} else {
  /** Numbers as prices have them, which are not in the repository. Every third card has none, and many are equal. sort_test.go makes the same. */
  const priced = japanese.cardsByNumber.map((card, at) => (at % 3 === 0 ? card : { ...card, cardmarket: { prices: { low: ((at * 7919) % 1000) / 4 } } }))
  const lists = { '/v2/cards': english.cardsByNumber, '/v2/sets': english.sets, '/ja/v2/cards': priced, '/ja/v2/sets': japanese.sets }
  const app = createApp(() => ({ ...english, cardsByNumber: shown(english.cardsByNumber), sets: shown(english.sets) }), undefined, { ...japanese, cardsByNumber: shown(priced), sets: shown(japanese.sets) })
  const sort = (list: string, orderBy: string) => { whole = []; app(new Request(`http://localhost${list}?orderBy=${encodeURIComponent(orderBy)}`)); return whole }
  if (what === 'speed') {
    // The last three are what somebody would write to keep the server busy.
    const long = 'attacks.text,abilities.text,flavorText,rules,images.small,images.large,name,artist,attacks.name,set.name'
    for (const [what, orderBy] of [['name', 'name'], ['ten times the same', Array(10).fill('images.large').join(',')], ['ten times one with equal values', Array(10).fill('attacks.text').join(',')], ['ten long ones', long]] as const) for (let round = -2; round <= 8; round++) {
      const started = performance.now()
      for (let i = 0; i < 3; i++) sort('/v2/cards', orderBy)
      if (round > 0) lines.push(JSON.stringify([what, round, (performance.now() - started) / 3]))
    }
  } else for (const [list, items] of Object.entries(lists)) {
    const fields = new Set<string>(), placeOf = new Map(items.map((item, at) => [item.id, at] as const))
    const collect = (value: unknown, path: string): void => {
      if (Array.isArray(value)) for (const item of value) collect(item, path)
      else if (value && typeof value === 'object') for (const [name, inner] of Object.entries(value)) { const at = path ? `${path}.${name}` : name; fields.add(at); collect(inner, at) }
    }
    for (const item of items) collect(item, '')
    for (const field of [...fields, 'nobody', 'set.id,number', 'rarity,-hp,name', 'name,-name,+name,number,name', '-hp,hp,rarity,-rarity', '-nobody,-name']) for (const orderBy of [field, `-${field}`]) {
      const found = sort(list, orderBy)
      if (found.length !== items.length) throw new Error(`${list} by ${orderBy} gives ${found.length} of ${items.length}`)
      lines.push(JSON.stringify([list, orderBy, sha1(Int32Array.from(found, ({ id }) => placeOf.get(id)!)), found.slice(0, 20).map(({ id }) => id)]))
    }
  }
}
process.stdout.write(`${lines.join('\n')}\n`)
