import { failure } from './app.ts'

const MINUTE = 60_000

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
}

/**
 * Limits each address to a number of requests, and an amount of the server's time, in one-minute windows.
 * 0 turns either limit off, but the time is only limited when the requests are.
 * Counting requests alone is not enough: a few slow searches can cost as much as thousands of ordinary requests.
 */
export function createLimiter(perMinute: number, busyMs: number, now: () => number = Date.now): Limiter {
  if (perMinute === 0) return { wait: () => 0, spend: () => {} }
  let windowEnds = 0
  let used = new Map<string, { requests: number; ms: number }>()
  const usage = (address: string) => {
    const key = groupOf(address)
    let entry = used.get(key)
    if (!entry) used.set(key, (entry = { requests: 0, ms: 0 }))
    return entry
  }
  return {
    wait(address) {
      const time = now()
      if (time >= windowEnds) { windowEnds = time + MINUTE; used = new Map() }
      const entry = usage(address)
      entry.requests++
      return entry.requests <= perMinute && (busyMs === 0 || entry.ms < busyMs) ? 0 : Math.ceil((windowEnds - time) / 1000)
    },
    spend(address, ms) { usage(address).ms += ms },
  }
}

export const tooMany = (seconds: number) => failure(429, { 'Retry-After': String(seconds) })
