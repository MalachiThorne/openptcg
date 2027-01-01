/** The HTTP API as a plain Request -> Response function. The network work is in server.ts. */
import { parseQuery, QueryError, valuesAt } from './query.ts'
import type { History } from './history.ts'
import { find } from './lookup.ts'
import { isStale, shopUrl } from './prices.ts'
import { comparable, compareReady, digits, type Store } from './store.ts'
import { handleV1 } from './v1.ts'

const MESSAGES: Record<number, string> = {
  400: 'Bad Request. Your request is either malformed, or is missing one or more required fields.',
  404: 'The requested resource was not found.',
  405: 'Method not allowed.',
  408: 'The request took too long to arrive.',
  429: 'Too many requests. Please slow down.',
  431: 'The request is too long. Split a long search into several shorter ones.',
  500: 'Something went wrong on our end.',
}
const CORS = { 'Access-Control-Allow-Origin': '*' }
export const MAX_PAGE_SIZE = 250
const MAX_HISTORY_DAYS = 3660
const MAX_SORT_FIELDS = 10

export function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'X-Content-Type-Options': 'nosniff', 'Cache-Control': status === 200 ? 'public, max-age=300' : 'no-store', ...CORS, ...headers },
  })
}
export const failure = (status: number, headers: Record<string, string> = {}) => json({ error: { message: MESSAGES[status], code: status } }, status, headers)

function positive(text: string | null, fallback: number): number {
  if (text === null || text === '') return fallback
  if (!/^\d+$/.test(text) || Number(text) < 1) throw new QueryError('Expected a positive whole number')
  return Number(text)
}

function sorted<T extends object>(items: readonly T[], orderBy: string): readonly T[] {
  const keys = orderBy.split(',').map((key) => key.trim()).filter(Boolean).map((key) => ({ path: key.replace(/^[-+]/, '').split('.'), sign: key.startsWith('-') ? -1 : 1 }))
  if (keys.length > MAX_SORT_FIELDS) throw new QueryError(`Sort by at most ${MAX_SORT_FIELDS} fields`)
  const read = (item: T) => keys.map(({ path }) => {
    const value = valuesAt(item, path)[0]
    return value === undefined ? undefined : path[0] === 'number' ? digits(value) : comparable(value)
  })
  const rows = items.map((item) => ({ item, values: read(item) }))
  rows.sort((a, b) => {
    for (let i = 0; i < keys.length; i++) {
      const x = a.values[i], y = b.values[i]
      if (x === undefined && y === undefined) continue
      if (x === undefined) return 1
      if (y === undefined) return -1
      const order = compareReady(x, y)
      if (order !== 0) return order * keys[i]!.sign
    }
    return 0
  })
  return rows.map(({ item }) => item)
}

/** Made when it is first needed, because a visitor can write a field a thousand levels deep that no card has. */
function lazily(make: () => (item: object) => object): (item: object) => object {
  let made: ((item: object) => object) | undefined
  return (item) => (made ??= make())(item)
}

/** Keeps only the requested fields. "set.name" keeps that one field inside set. */
function projector(fields: string[]): (item: object) => object {
  const parts = [...Map.groupBy(fields, (field) => field.split('.', 1)[0]!)].map(([head, group]) => ({ head, below: group.includes(head) ? undefined : lazily(() => projector(group.map((field) => field.slice(head.length + 1)))) }))
  return (item) => {
    const out: Record<string, unknown> = {}
    for (const { head, below } of parts) {
      const value = (item as Record<string, unknown>)[head]
      const inner = (v: unknown): unknown => (Array.isArray(v) ? v.map(inner) : v && typeof v === 'object' ? below!(v) : undefined)
      const kept = below ? inner(value) : value
      if (kept !== undefined) out[head] = kept
    }
    return out
  }
}

/** The fields in `select`, or none when the whole item is wanted. */
const selected = (params: URLSearchParams) => params.get('select')?.split(',').map((field) => field.trim()).filter(Boolean) ?? []

function search(items: readonly object[], params: URLSearchParams): Response {
  const asked = params.get('q')?.trim()
  const q = asked === '*' || asked === '*:*' ? undefined : asked
  const orderBy = params.get('orderBy')
  const page = positive(params.get('page'), 1)
  // JSON has no way to write a number that is this far off, and would send null.
  if (!Number.isSafeInteger(page)) throw new QueryError('There is no such page')
  const pageSize = Math.min(positive(params.get('pageSize'), MAX_PAGE_SIZE), MAX_PAGE_SIZE)
  let found = q ? find(items, parseQuery(q)) : items
  if (orderBy) found = sorted(found, orderBy)
  let data = found.slice((page - 1) * pageSize, page * pageSize)
  const fields = selected(params)
  if (fields.length) data = data.map(projector(fields))
  return json({ data, page, pageSize, count: data.length, totalCount: found.length })
}

function one(item: object | undefined, params: URLSearchParams): Response {
  if (!item) return failure(404)
  const fields = selected(params)
  return json({ data: fields.length ? projector(fields)(item) : item })
}

/** The prices of one card over the last days, for a chart. */
function pastPrices(store: Store, history: History, id: string, params: URLSearchParams): Response {
  if (!store.cardById.has(id)) return failure(404)
  const days = Math.min(positive(params.get('days'), 90), MAX_HISTORY_DAYS)
  const date = (back: number) => new Date(Date.now() - back * 24 * 60 * 60 * 1000).toISOString().slice(0, 10).replaceAll('-', '/')
  const from = date(days - 1), to = date(0), link = store.links[id]
  const shop = (name: 'tcgplayer' | 'cardmarket', currency: string, product: number | undefined) => ({ currency, prices: product === undefined ? {} : history.read(name, product, from, to) })
  const cardmarket = shop('cardmarket', 'EUR', link?.cm)
  // As with today's prices: Cardmarket also lists a "reverse holo" price for cards that were never printed that way.
  if (link?.reverse !== 1) delete cardmarket.prices.reverseHoloTrend
  return json({ data: { id, from, to, tcgplayer: shop('tcgplayer', 'USD', link?.tp), cardmarket } })
}

function handleV2(store: Store, resource: string | undefined, id: string | undefined, params: URLSearchParams): Response {
  if (resource === 'cards') return id === undefined ? search(store.cardsByNumber, params) : one(store.cardById.get(id), params)
  if (resource === 'sets') return id === undefined ? search(store.sets, params) : one(store.setById.get(id), params)
  if (id === undefined && (resource === 'types' || resource === 'subtypes' || resource === 'supertypes' || resource === 'rarities')) return json({ data: store.lists[resource] })
  return failure(404)
}

function health(store: Store, history: boolean, japanese: Store | undefined): Response {
  const shop = (key: 'tcgplayer' | 'cardmarket') => {
    const updatedAt = store.cards.find((card) => card[key])?.[key]?.updatedAt ?? null
    return { updatedAt, stale: isStale(updatedAt) }
  }
  return json({ ok: true, version: process.env.VERSION || 'dev', sets: store.sets.length, cards: store.cards.length, japanese: japanese ? { sets: japanese.sets.length, cards: japanese.cards.length } : null, history, prices: { tcgplayer: shop('tcgplayer'), cardmarket: shop('cardmarket') } }, 200, { 'Cache-Control': 'no-store' })
}

export function createApp(getStore: () => Store, history?: History, japanese?: Store): (request: Request) => Response {
  return (request) => {
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: { ...CORS, 'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS', 'Access-Control-Allow-Headers': request.headers.get('Access-Control-Request-Headers') ?? 'X-Api-Key, Content-Type', 'Access-Control-Max-Age': '86400' } })
    }
    if (request.method !== 'GET' && request.method !== 'HEAD') return failure(405)
    try {
      const store = getStore()
      const url = new URL(request.url)
      const [version, resource, id, extra, ...rest] = url.pathname.split('/').filter(Boolean).map(decodeURIComponent)
      if (version === 'health') return resource === undefined ? health(store, history !== undefined, japanese) : failure(404)
      if (history && version === 'v2' && resource === 'cards' && extra === 'prices' && rest.length === 0) return pastPrices(store, history, id!, url.searchParams)
      // The same addresses as /v2 with the language in front, such as /ja/v2/cards/SV3_ja-6.
      if (version === 'ja') return japanese && resource === 'v2' && rest.length === 0 ? handleV2(japanese, id, extra, url.searchParams) : failure(404)
      if (extra !== undefined) return failure(404)
      if (version === 'prices' && resource && id) {
        const target = shopUrl(store, resource, id)
        return target ? new Response(null, { status: 302, headers: { Location: target, ...CORS } }) : failure(404)
      }
      if (version === 'v1') return handleV1(store, resource, id, url.searchParams)
      return version === 'v2' ? handleV2(store, resource, id, url.searchParams) : failure(404)
    } catch (error) {
      if (error instanceof QueryError || error instanceof URIError) return failure(400)
      console.error(error)
      return failure(500)
    }
  }
}
