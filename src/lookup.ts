/** Runs a search without reading every card for it. */
import { compile, filterWithinLimit, fold, valuesAt, wordsOf, wordsOfCard, type Query } from './query.ts'

/** Fields people search by. Visitors choose the field names, so keeping every field they can think of would fill the memory. Prices are left out because they change. */
const FIELDS = new Set(['id', 'name', 'number', 'hp', 'supertype', 'subtypes', 'types', 'rarity', 'artist', 'evolvesFrom', 'nationalPokedexNumbers', 'regulationMark', 'convertedRetreatCost', 'attacks.name', 'abilities.name', 'legalities.standard', 'legalities.expanded', 'set.id', 'set.name', 'set.series', 'set.ptcgoCode', 'set.releaseDate'])

/** One field of every item, by the item's position: a value, a list when there are several, or undefined. And for each word, the positions of the items that have it. */
type Column = { values: unknown[]; words: Map<string, number[]> }
const columns = new WeakMap<readonly object[], Map<string, Column>>()

function columnOf(items: readonly object[], field: string): Column | undefined {
  if (!FIELDS.has(field)) return undefined
  let known = columns.get(items)
  if (!known) columns.set(items, (known = new Map()))
  let column = known.get(field)
  if (column) return column
  const path = field.split('.'), words: Column['words'] = new Map()
  const values = items.map((item, at) => {
    const found = valuesAt(item, path)
    for (const word of new Set(found.flatMap((value) => wordsOfCard(fold(String(value)))))) {
      const positions = words.get(word)
      if (positions) positions.push(at)
      else words.set(word, [at])
    }
    return found.length > 1 ? found : found[0]
  })
  known.set(field, (column = { values, words }))
  return column
}

const shortest = (found: number[][]) => found.reduce<number[] | undefined>((best, next) => (best && best.length <= next.length ? best : next), undefined)

/** In order, every position that can fit the search and some that do not. Undefined when it could be any, or when joining lists would take longer than reading the items: `room` is for the whole search, however it is nested. */
function candidates(items: readonly object[], query: Query, room: { left: number }): number[] | undefined {
  if (query.kind === 'field') {
    const { match } = query, words = columnOf(items, query.field)?.words
    if (!words || match.kind === 'range' || /[*?]/.test(match.text)) return undefined
    return shortest(wordsOf(match.text).map((word) => words.get(word) ?? []))
  }
  if (query.kind === 'and') return shortest(query.parts.map((part) => candidates(items, part, room)).filter((found) => found !== undefined))
  if (query.kind === 'or') {
    const all = new Set<number>()
    for (const part of query.parts) {
      const found = candidates(items, part, room)
      if (!found || (room.left -= found.length) < 0) return undefined
      for (const at of found) all.add(at)
    }
    return [...all].sort((a, b) => a - b)
  }
  return undefined
}

/** The positions worth trying, in order. Every item that fits the search is among them. */
export const narrow = (items: readonly object[], query: Query): readonly number[] => candidates(items, query, { left: items.length }) ?? [...items.keys()]

/** The items that fit the search, in their order. */
export function find<T extends object>(items: readonly T[], query: Query): T[] {
  const fits = compile<number>(query, (field, test) => {
    const values = columnOf(items, field)?.values
    if (!values) return undefined
    return (at) => { const value = values[at]; return value !== undefined && (Array.isArray(value) ? value.some(test) : test(value)) }
  }, (at) => items[at])
  return filterWithinLimit(narrow(items, query), fits).map((at) => items[at]!)
}
