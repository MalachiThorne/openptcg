// Loaded into the server with --import: stands in for the two price downloads, so tests never use the network.
import { existsSync } from 'node:fs'
import { join } from 'node:path'

const mode = process.env.FAKE_SHOPS
/** Modes in which both shops fail every time, so the pause before the next try can be short. */
const BROKEN = ['down', 'cut short', 'broken off', 'a page', 'silent']
function reply(body) {
  const text = typeof body === 'string' ? body : JSON.stringify(body)
  if (mode === 'cut short') return new Response(text.slice(0, text.length / 2))
  // The connection is lost in the middle.
  if (mode === 'broken off') return new Response(new ReadableStream({ start(stream) { stream.enqueue(new TextEncoder().encode(text.slice(0, text.length / 2))); stream.error(new TypeError('terminated')) } }))
  if (mode === 'a page') return new Response('<!doctype html><title>Back soon</title>', { headers: { 'Content-Type': 'text/html' } })
  return new Response(text)
}
if (mode === 'silent') AbortSignal.timeout = ((real) => (ms) => real(ms / 1000))(AbortSignal.timeout)
globalThis.setTimeout = ((real) => (run, ms, ...rest) => real(run, ms >= 1500 && ms <= 6000 && (BROKEN.includes(mode) || mode === 'cardmarket-down') ? 1 : ms, ...rest))(globalThis.setTimeout)
/** With FAKE_HOURS, hours pass at once, or in as many milliseconds as it says. Says how many, and what was asked for. */
const fast = process.env.FAKE_HOURS !== undefined
if (fast) globalThis.setTimeout = ((real) => (run, ms, ...rest) => { const hours = ms / 3_600_000; if (hours >= 1) console.log(`Waited ${hours} h`); return real(run, hours >= 1 ? Number(process.env.FAKE_HOURS) || 50 : ms, ...rest) })(globalThis.setTimeout)
const cardmarket = JSON.parse(process.env.FAKE_CARDMARKET ?? '[]')
const tcgplayer = { productId: 509879, subTypeName: 'Holofoil', lowPrice: mode === 'nonsense' ? 'N/A' : 1, midPrice: 2, highPrice: 3, marketPrice: 2.5, directLowPrice: null }
/** The same list, but the shop calls its main price something else. */
const renamed = (row) => Object.fromEntries(Object.entries(row).map(([key, value]) => [key.replace(/^(marketPrice|avg)$/, 'new_$1'), value]))
const now = new Date(Date.now() - (mode === 'old' ? 10 : 0) * 24 * 60 * 60 * 1000).toISOString()
/** With FAKE_CLOSED, the shops answer once a file called "open" stands next to the prices. */
const opened = async () => { while (process.env.FAKE_CLOSED === 'on' && !existsSync(join(process.env.PRICES_DIR, 'open'))) await new Promise((resolve) => setTimeout(resolve, 20)) }
globalThis.fetch = async (input, init) => {
  await opened()
  const url = String(input)
  if (fast) console.log(`Asked for ${url.split('/').at(-1)}`)
  if (mode === 'down') throw new Error('network down')
  // Accepts the request and never answers, so only our own patience ends it.
  if (mode === 'silent') return new Promise((_, reject) => init?.signal?.addEventListener('abort', () => reject(init.signal.reason)))
  if (url.endsWith('last-updated.txt')) return reply(now)
  if (url.endsWith('/groups')) return reply({ results: mode === 'empty' ? [] : [{ groupId: 1 }] })
  if (url.endsWith('/prices')) return reply({ results: [mode === 'renamed' ? renamed(tcgplayer) : tcgplayer] })
  if (mode === 'cardmarket-down') return new Response('', { status: 503 })
  if (mode === 'changed') return reply({ somethingElse: true })
  if (mode === 'nonsense') return reply({ createdAt: 'garbage', priceGuides: cardmarket })
  return reply({ createdAt: now, priceGuides: mode === 'empty' ? [] : mode === 'renamed' ? cardmarket.map(renamed) : cardmarket })
}
