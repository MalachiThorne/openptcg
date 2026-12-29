/** The Lucene-style search language used by the `q` parameter. */

export class QueryError extends Error {}

const MAX_DEPTH = 50
/** Searches run on the one thread that serves everybody, so a search that takes longer than this is refused. */
const MAX_SEARCH_MS = Number(process.env.MAX_SEARCH_MS ?? 1000)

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

const foldCache = new Map<string, string>()
export function fold(text: string): string {
  let folded = foldCache.get(text)
  if (folded === undefined) {
    folded = text.normalize('NFD').replace(/\p{M}/gu, '').replace(/[’‘]/g, "'").toLowerCase()
    if (foldCache.size > 200_000) foldCache.clear()
    foldCache.set(text, folded)
  }
  return folded
}
const wordsOf = (folded: string) => folded.match(/[\p{L}\p{N}']+/gu) ?? []

export function parseQuery(input: string): Query {
  let at = 0
  let depth = 0
  const space = () => { while (/\s/.test(input[at] ?? '')) at++ }
  const fail = (): never => { throw new QueryError(`Malformed query at position ${at}`) }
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
  function range(): Match {
    const from = input[at] === '['
    at++
    const end = input.slice(at).search(/[\]}]/)
    if (end < 0) fail()
    const parts = /^\s*(\S+)\s+TO\s+(\S+)\s*$/.exec(input.slice(at, at + end))
    if (!parts) fail()
    at += end
    const to = input[at++] === ']'
    const value = (text: string) => (text === '*' ? null : fold(text.replace(/^"|"$/g, '')))
    return { kind: 'range', from: { value: value(parts![1]!), inclusive: from }, to: { value: value(parts![2]!), inclusive: to } }
  }
  function value(field: string, exact: boolean): Query {
    const c = input[at]
    if (c === '(') return group(field)
    if (c === '[' || c === '{') return { kind: 'field', field, match: range() }
    const text = fold(c === '"' ? quoted() : bare())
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
    return value(field!, exact)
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
  return typeof source === 'object' ? valuesAt((source as Record<string, unknown>)[path[depth]!], path, depth + 1) : []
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

function matcher(match: Match): (value: unknown) => boolean {
  if (match.kind === 'range') {
    const { from, to } = match
    const numeric = [from.value, to.value].every((v) => v === null || (v !== '' && Number.isFinite(Number(v))))
    const read = (v: unknown) => (numeric ? (typeof v === 'number' ? v : /^\d+(\.\d+)?$/.test(String(v)) ? Number(v) : null) : fold(String(v)))
    const low = from.value === null ? null : numeric ? Number(from.value) : from.value
    const high = to.value === null ? null : numeric ? Number(to.value) : to.value
    return (raw) => {
      const v = read(raw)
      if (v === null) return false
      return (low === null || v > low || (from.inclusive && v === low)) && (high === null || v < high || (to.inclusive && v === high))
    }
  }
  const { text } = match
  if (match.kind === 'exact') {
    return (v) => glob(text, fold(String(v)))
  }
  if (/[*?]/.test(text)) {
    return (v) => { const folded = fold(String(v)); return glob(text, folded) || wordsOf(folded).some((word) => glob(text, word)) }
  }
  const wanted = wordsOf(text)
  if (wanted.length === 0) return (v) => fold(String(v)) === text
  // "venusaur-ex" means the hyphenated name, not "Venusaur ex".
  const hyphenated = text.includes('-')
  return (v) => {
    const folded = fold(String(v))
    if (hyphenated && !folded.includes(text)) return false
    const words = wordsOf(folded)
    for (let start = 0; start + wanted.length <= words.length; start++) {
      if (wanted.every((word, i) => words[start + i] === word)) return true
    }
    return false
  }
}

export function compile(query: Query): (item: object) => boolean {
  if (query.kind === 'not') { const part = compile(query.part); return (item) => !part(item) }
  if (query.kind === 'field') {
    const path = query.field.split('.')
    const test = matcher(query.match)
    return (item) => valuesAt(item, path).some(test)
  }
  const parts = query.parts.map(compile)
  return query.kind === 'and' ? (item) => parts.every((p) => p(item)) : (item) => parts.some((p) => p(item))
}
