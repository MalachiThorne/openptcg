/** The Lucene-style search language used by the `q` parameter. */

import { numberSetting } from './settings.ts'

export class QueryError extends Error {}

const MAX_DEPTH = 50
/** Searches run on the one thread that serves everybody, so a search that takes longer than this is refused. 0 turns that off. */
export const MAX_SEARCH_MS = numberSetting('MAX_SEARCH_MS', 1000) || Infinity

export function filterWithinLimit<T>(items: readonly T[], keep: (item: T) => boolean): T[] {
  const deadline = performance.now() + MAX_SEARCH_MS
  return items.filter((item, i) => {
    if (i % 32 === 0 && performance.now() > deadline) throw new QueryError('This search takes too long. Use fewer or simpler terms.')
    return keep(item)
  })
}

type Bound = { value: string | null; inclusive: boolean }
type Match =
  | { kind: 'words'; text: string }
  | { kind: 'exact'; text: string }
  | { kind: 'range'; from: Bound; to: Bound }
export type Query =
  | { kind: 'and' | 'or'; parts: Query[] }
  | { kind: 'not'; part: Query }
  | { kind: 'field'; field: string; match: Match }

/** Ignores accents and case. The two marks that stay make other letters in Japanese: ハ, バ and パ. Use this for text from a request: remembering that would let visitors fill the memory. */
export const foldInput = (text: string) => text.normalize('NFD').replace(/(?![\u3099\u309A])\p{M}/gu, '').normalize('NFC').replace(/[’‘]/g, "'").toLowerCase()

const foldCache = new Map<string, string>()
/** The same for card data, which repeats, so the answer is remembered. */
export function fold(text: string): string {
  let folded = foldCache.get(text)
  if (folded === undefined) {
    folded = foldInput(text)
    if (foldCache.size > 200_000) foldCache.clear()
    foldCache.set(text, folded)
  }
  return folded
}
/** Japanese has no spaces, so a word also ends where the script changes: ロケット団のミュウツーex is ロケット, 団, の, ミュウツー and ex. */
const WORDS = /[\p{sc=Katakana}ー]+|\p{sc=Hiragana}+|\p{sc=Han}+|[[\p{L}\p{N}']--[\p{sc=Katakana}\p{sc=Hiragana}\p{sc=Han}ー]]+/gv
export const wordsOf = (folded: string): string[] => folded.match(WORDS) ?? []
const wordCache = new Map<string, string[]>()
export function wordsOfCard(folded: string): string[] {
  let words = wordCache.get(folded)
  if (!words) {
    if (wordCache.size > 200_000) wordCache.clear()
    wordCache.set(folded, (words = wordsOf(folded)))
  }
  return words
}

export function parseQuery(input: string): Query {
  let at = 0
  let depth = 0
  const space = () => { while (/\s/.test(input[at] ?? '')) at++ }
  const fail: () => never = () => { throw new QueryError(`Malformed query at position ${at}`) }
  const keyword = (word: string) => {
    space()
    if (input.slice(at, at + word.length).toUpperCase() !== word || !/[\s(]/.test(input[at + word.length] ?? '')) return false
    at += word.length
    return true
  }

  function quoted(): string {
    let text = ''
    at++
    while (at < input.length && input[at] !== '"') {
      if (input[at] === '\\' && at + 1 < input.length) at++
      text += input[at++]
    }
    if (input[at] !== '"') fail()
    at++
    return text
  }
  function bare(): string {
    let text = ''
    while (at < input.length && !/[\s()"[\]{}]/.test(input[at]!)) {
      if (input[at] === '\\' && at + 1 < input.length) at++
      text += input[at++]
    }
    return text || fail()
  }
  /** One end of a range, or null for "*". */
  function end(): string | null {
    space()
    if (input[at] === '"') return foldInput(quoted())
    const text = bare()
    return text === '*' ? null : foldInput(text)
  }
  function range(): Extract<Match, { kind: 'range' }> {
    const from = { inclusive: input[at++] === '[', value: end() }
    const between = /^\s+TO\s/.exec(input.slice(at)) ?? fail()
    at += between[0].length
    const value = end()
    space()
    if (input[at] !== ']' && input[at] !== '}') fail()
    return { kind: 'range', from, to: { value, inclusive: input[at++] === ']' } }
  }
  /** ">=300" is a range with one end. */
  function comparison(): Extract<Match, { kind: 'range' }> {
    const above = input[at++] === '>'
    const inclusive = input[at] === '='
    if (inclusive) at++
    const bound = { value: end(), inclusive }, open = { value: null, inclusive: true }
    return { kind: 'range', from: above ? bound : open, to: above ? open : bound }
  }
  /** A badly written date is refused here, so that the answer does not depend on which cards the search gets to. */
  function checked(field: string, match: Extract<Match, { kind: 'range' }>): Match {
    if (/(?:^|\.)(?:releasedate|updatedat)$/i.test(field)) for (const { value } of [match.from, match.to]) if (value !== null) dateEnd(value)
    return match
  }
  function value(field: string, exact: boolean): Query {
    const c = input[at]
    if (c === '(') return group(field)
    if (c === '[' || c === '{') return { kind: 'field', field, match: checked(field, range()) }
    if (c === '>' || c === '<') return { kind: 'field', field, match: checked(field, comparison()) }
    const text = foldInput(c === '"' ? quoted() : bare())
    return { kind: 'field', field, match: { kind: exact ? 'exact' : 'words', text } }
  }
  function group(field: string | null): Query {
    at++
    if (++depth > MAX_DEPTH) fail()
    const inner = either(field)
    space()
    if (input[at] !== ')') fail()
    at++
    depth--
    return inner
  }
  function unary(field: string | null): Query {
    space()
    if (keyword('NOT') || input[at] === '-') {
      if (input[at] === '-') at++
      if (++depth > MAX_DEPTH) fail()
      const part = unary(field)
      depth--
      return { kind: 'not', part }
    }
    if (input[at] === '+') at++
    let exact = false
    if (input[at] === '!') { exact = true; at++ }
    if (input[at] === '(') return group(field)
    const named = /^([A-Za-z0-9_]+(?:\.[A-Za-z0-9_]+)*):/.exec(input.slice(at))
    if (named) {
      at += named[0].length
      space()
      return value(named[1]!, exact)
    }
    if (field === null) fail()
    return value(field, exact)
  }
  function every(field: string | null): Query {
    const parts = [unary(field)]
    for (;;) {
      space()
      if (at >= input.length || input[at] === ')') break
      if (/^OR[\s(]/i.test(input.slice(at))) break
      keyword('AND')
      parts.push(unary(field))
    }
    return parts.length === 1 ? parts[0]! : { kind: 'and', parts }
  }
  function either(field: string | null): Query {
    const parts = [every(field)]
    while (keyword('OR')) parts.push(every(field))
    return parts.length === 1 ? parts[0]! : { kind: 'or', parts }
  }

  const query = either(null)
  space()
  if (at < input.length) fail()
  return query
}

/** Every leaf value at a dotted path, looking inside arrays. */
export function valuesAt(source: unknown, path: string[], depth = 0): unknown[] {
  if (source === undefined || source === null) return []
  if (Array.isArray(source)) return source.flatMap((item) => valuesAt(item, path, depth))
  if (depth === path.length) return typeof source === 'object' ? Object.values(source).flatMap((v) => valuesAt(v, [], 0)) : [source]
  const name = path[depth]!
  // Only the card's own fields: every JavaScript object also has some of its own, such as "toString".
  return typeof source === 'object' && Object.hasOwn(source, name) ? valuesAt((source as Record<string, unknown>)[name], path, depth + 1) : []
}

/** Whether any value that `valuesAt` would give passes the test. Stops at the first and makes no lists, because a search does this for thousands of cards. */
function anyAt(source: unknown, path: string[], test: (value: unknown) => boolean, depth = 0): boolean {
  if (source === undefined || source === null) return false
  if (Array.isArray(source)) return source.some((item) => anyAt(item, path, test, depth))
  if (depth === path.length) return typeof source === 'object' ? Object.values(source).some((value) => anyAt(value, path, test, depth)) : test(source)
  const name = path[depth]!
  return typeof source === 'object' && Object.hasOwn(source, name) && anyAt((source as Record<string, unknown>)[name], path, test, depth + 1)
}

/** Matches * and ? in linear-ish time. A regular expression here would let one crafted search stall the server. */
function glob(pattern: string, text: string): boolean {
  let p = 0, t = 0, star = -1, resume = 0
  while (t < text.length) {
    if (pattern[p] === '*') { star = p++; resume = t }
    else if (p < pattern.length && (pattern[p] === '?' || pattern[p] === text[t])) { p++; t++ }
    else if (star >= 0) { p = star + 1; t = ++resume }
    else return false
  }
  while (pattern[p] === '*') p++
  return p === pattern.length
}

const isDate = (value: unknown): value is string => typeof value === 'string' && /^\d{4}\/\d\d\/\d\d/.test(value)
/** An end that is compared with dates, written the way cards have them: "2020", "2020/08/14" or "2020/08/14 09:35:00". */
function dateEnd(text: string): string {
  if (!/^\d{4}([/-]\d\d([/-]\d\d([ t]\d\d:\d\d(:\d\d)?)?)?)?$/.test(text)) throw new QueryError('Write a date like 2020/12/31')
  return text.replaceAll('-', '/').replace('t', ' ')
}
/** Only as much of the date is compared as the end has, so all of 2020 counts as "2020". */
function dateFits(date: string, from: Bound, to: Bound): boolean {
  const low = from.value === null ? null : dateEnd(from.value), high = to.value === null ? null : dateEnd(to.value)
  const start = date.slice(0, low?.length), stop = date.slice(0, high?.length)
  return (low === null || start > low || (from.inclusive && start === low)) && (high === null || stop < high || (to.inclusive && stop === high))
}

function matcher(match: Match): (value: unknown) => boolean {
  if (match.kind === 'range') {
    const { from, to } = match
    if (from.value === null && to.value === null) return () => true
    const numeric = [from.value, to.value].every((v) => v === null || (v !== '' && Number.isFinite(Number(v))))
    const low = from.value === null ? null : numeric ? Number(from.value) : from.value
    const high = to.value === null ? null : numeric ? Number(to.value) : to.value
    const within = (v: string | number) => (low === null || v > low || (from.inclusive && v === low)) && (high === null || v < high || (to.inclusive && v === high))
    return (raw) => {
      if (numeric) {
        // The slow check of how a number is written comes last, because few cards get that far.
        const v = Number(raw)
        if (!Number.isNaN(v)) return within(v) && (typeof raw === 'number' || /^\d+(\.\d+)?$/.test(String(raw)))
      }
      if (isDate(raw)) return dateFits(raw, from, to)
      return !numeric && within(fold(String(raw)))
    }
  }
  const { text } = match
  if (match.kind === 'exact') {
    return (v) => glob(text, fold(String(v)))
  }
  if (/[*?]/.test(text)) {
    return (v) => { const folded = fold(String(v)); return glob(text, folded) || wordsOfCard(folded).some((word) => glob(text, word)) }
  }
  const wanted = wordsOf(text)
  if (wanted.length === 0) return (v) => fold(String(v)) === text
  // "venusaur-ex" means the hyphenated name, not "Venusaur ex".
  const hyphenated = text.includes('-')
  return (v) => {
    const folded = fold(String(v))
    if (hyphenated && !folded.includes(text)) return false
    const words = wordsOfCard(folded)
    for (let start = 0; start + wanted.length <= words.length; start++) {
      if (wanted.every((word, i) => words[start + i] === word)) return true
    }
    return false
  }
}

type Test = (value: unknown) => boolean
/** Makes the check whether a field of an item has a value that passes the test. */
type Has<T> = (field: string, test: Test) => (item: T) => boolean

/**
 * Apps look up whole decks with "id:a OR id:b OR ...". Grouping the parts by their first word means
 * each card is tried against the few parts that could match it, not against the whole list.
 */
function anyOfWords<T>(parts: Query[], has: Has<T>): ((item: T) => boolean) | undefined {
  const byFirstWord = new Map<string, Test[]>()
  let field: string | undefined
  for (const part of parts) {
    if (part.kind !== 'field' || part.match.kind !== 'words' || /[*?]/.test(part.match.text) || part.field !== (field ??= part.field)) return undefined
    const word = wordsOf(part.match.text)[0]
    if (word === undefined) return undefined
    const group = byFirstWord.get(word)
    if (group) group.push(matcher(part.match))
    else byFirstWord.set(word, [matcher(part.match)])
  }
  return has(field!, (value) => wordsOfCard(fold(String(value))).some((word) => byFirstWord.get(word)?.some((test) => test(value))))
}

/** Checks items themselves, or whatever stands for them: then `known` reads the fields it has at hand, and `itemOf` finds the item for the others. */
export function compile<T = object>(query: Query, known?: (...field: Parameters<Has<T>>) => ReturnType<Has<T>> | undefined, itemOf: (item: T) => unknown = (item) => item): (item: T) => boolean {
  const has: Has<T> = (field, test) => {
    const path = field.split('.')
    return known?.(field, test) ?? ((item) => anyAt(itemOf(item), path, test))
  }
  const of = (part: Query): ((item: T) => boolean) => {
    if (part.kind === 'not') { const inner = of(part.part); return (item) => !inner(item) }
    if (part.kind === 'field') return has(part.field, matcher(part.match))
    const parts = part.parts.map(of)
    if (part.kind === 'and') return (item) => parts.every((fits) => fits(item))
    return anyOfWords(part.parts, has) ?? ((item) => parts.some((fits) => fits(item)))
  }
  return of(query)
}
