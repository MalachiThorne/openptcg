import { failure } from './app.ts'

const MINUTE = 60_000
/** The largest answer is about 0.8 MB, so one address holds at most about 80 MB, however high RATE_LIMIT is. Browsers and proxies ask for about 100 things at once. */
const MAX_UNFINISHED = 100

/** The address without the port that some proxies add: "203.0.113.1:1000" or "[2001:db8::1]:443". */
export const addressOf = (text: string) => /^\[([^\]]+)\](?::\d+)?$/.exec(text)?.[1] ?? /^(\d+(?:\.\d+){3}):\d+$/.exec(text)?.[1] ?? text

/** One home or phone usually owns a whole IPv6 /64, so those addresses share a count. */
const groupOf = (address: string) => {
  const ip = address.replace(/^::ffff:(?=\d+\.)/, '')
  if (!ip.includes(':')) return ip
  const [head = '', tail] = ip.split('::')
  const start = head ? head.split(':') : []
  const end = tail ? tail.split(':') : []
  const full = tail === undefined ? start : [...start, ...Array<string>(Math.max(0, 8 - start.length - end.length)).fill('0'), ...end]
  return full.slice(0, 4).join(':')
}

export type Limiter = {
  /** Counts a request. Returns 0 when allowed, or the seconds to wait. */
  wait(address: string): number
  /** Records how long the server worked on a request. */
  spend(address: string, ms: number): void
  /** Counts an answer that the visitor has not taken yet, until `release`. */
  hold(address: string): void
  release(address: string): void
  /** The headers that say how much is left. `exposed` is what web pages may already read. Empty when there is no limit. */
  headers(address: string, exposed?: string): Record<string, string>
}

/**
 * Limits each address to a number of requests, and an amount of the server's time, in one-minute windows.
 * 0 turns either limit off, but the time is only limited when the requests are.
 * Counting requests alone is not enough: a few slow searches can cost as much as thousands of ordinary requests.
 * An address may also have no more unfinished answers than requests per minute. Somebody within the limit only gets there by leaving answers from earlier minutes unread.
 */
export function createLimiter(perMinute: number, busyMs: number, now: () => number = Date.now): Limiter {
  if (perMinute === 0) return { wait: () => 0, spend: () => {}, hold: () => {}, release: () => {}, headers: () => ({}) }
  let windowEnds = 0
  let used = new Map<string, { requests: number; ms: number }>()
  // Kept apart from `used`, because an answer can take longer than the minute.
  const unfinished = new Map<string, number>()
  const isFull = (address: string) => (unfinished.get(groupOf(address)) ?? 0) >= Math.min(perMinute, MAX_UNFINISHED)
  const usage = (address: string) => {
    const key = groupOf(address)
    let entry = used.get(key)
    if (!entry) used.set(key, (entry = { requests: 0, ms: 0 }))
    return entry
  }
  const outOfTime = (entry: { ms: number }) => busyMs !== 0 && entry.ms >= busyMs
  return {
    wait(address) {
      const time = now()
      if (time >= windowEnds) { windowEnds = time + MINUTE; used = new Map() }
      const entry = usage(address)
      entry.requests++
      return entry.requests <= perMinute && !outOfTime(entry) && !isFull(address) ? 0 : Math.ceil((windowEnds - time) / 1000)
    },
    spend(address, ms) { usage(address).ms += ms },
    hold(address) { const key = groupOf(address); unfinished.set(key, (unfinished.get(key) ?? 0) + 1) },
    release(address) {
      const key = groupOf(address), left = (unfinished.get(key) ?? 0) - 1
      if (left > 0) unfinished.set(key, left)
      else unfinished.delete(key)
    },
    headers(address, exposed) {
      const time = now()
      // The minute can end while an answer is being made. Then everything is available again.
      const ended = time >= windowEnds
      const entry = usage(address)
      // Without time left the next request is refused, however few were made.
      const remaining = isFull(address) ? 0 : ended ? perMinute : outOfTime(entry) ? 0 : Math.max(0, perMinute - entry.requests)
      const names = 'RateLimit-Limit, RateLimit-Remaining, RateLimit-Reset'
      return {
        'ratelimit-limit': String(perMinute),
        'ratelimit-remaining': String(remaining),
        'ratelimit-reset': String(ended ? 0 : Math.ceil((windowEnds - time) / 1000)),
        'access-control-expose-headers': exposed ? `${exposed}, ${names}` : names,
      }
    },
  }
}

export const tooMany = (seconds: number) => failure(429, { 'Retry-After': String(seconds), 'Access-Control-Expose-Headers': 'Retry-After' })
