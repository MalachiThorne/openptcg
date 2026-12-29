import { failure } from './app.ts'

const MINUTE = 60_000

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

/** Counts requests per address in one-minute windows. Returns 0 when allowed, or the seconds to wait. */
export function createLimiter(perMinute: number, now: () => number = Date.now): (address: string) => number {
  if (!(perMinute > 0)) return () => 0
  let windowEnds = 0
  let counts = new Map<string, number>()
  return (address) => {
    const time = now()
    if (time >= windowEnds) { windowEnds = time + MINUTE; counts = new Map() }
    const key = groupOf(address)
    const count = (counts.get(key) ?? 0) + 1
    counts.set(key, count)
    return count <= perMinute ? 0 : Math.ceil((windowEnds - time) / 1000)
  }
}

export const tooMany = (seconds: number) => failure(429, { 'Retry-After': String(seconds) })
