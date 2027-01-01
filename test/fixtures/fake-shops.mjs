// Loaded into the server with --import: stands in for the two price downloads, so tests never use the network.
import { existsSync } from 'node:fs'
import { join } from 'node:path'

const mode = process.env.FAKE_SHOPS
const reply = (body) => new Response(typeof body === 'string' ? body : JSON.stringify(body))
globalThis.setTimeout = ((real) => (run, ms, ...rest) => real(run, ms >= 1500 && ms <= 6000 && (mode === 'down' || mode === 'cardmarket-down') ? 1 : ms, ...rest))(globalThis.setTimeout)
/** With FAKE_HOURS, hours pass at once. Says how many, and what was asked for. */
const fast = process.env.FAKE_HOURS === 'on'
if (fast) globalThis.setTimeout = ((real) => (run, ms, ...rest) => { const hours = ms / 3_600_000; if (hours >= 1) console.log(`Waited ${hours} h`); return real(run, hours >= 1 ? 50 : ms, ...rest) })(globalThis.setTimeout)
const cardmarket = JSON.parse(process.env.FAKE_CARDMARKET ?? '[]')
const tcgplayer = { productId: 509879, subTypeName: 'Holofoil', lowPrice: mode === 'nonsense' ? 'N/A' : 1, midPrice: 2, highPrice: 3, marketPrice: 2.5, directLowPrice: null }
/** The same list, but the shop calls its main price something else. */
const renamed = (row) => Object.fromEntries(Object.entries(row).map(([key, value]) => [key.replace(/^(marketPrice|avg)$/, 'new_$1'), value]))
const now = new Date(Date.now() - (mode === 'old' ? 10 : 0) * 24 * 60 * 60 * 1000).toISOString()
/** With FAKE_CLOSED, the shops answer once a file called "open" stands next to the prices. */
const opened = async () => { while (process.env.FAKE_CLOSED === 'on' && !existsSync(join(process.env.PRICES_DIR, 'open'))) await new Promise((resolve) => setTimeout(resolve, 20)) }
globalThis.fetch = async (input) => {
  await opened()
  const url = String(input)
  if (fast) console.log(`Asked for ${url.split('/').at(-1)}`)
  if (mode === 'down') throw new Error('network down')
  if (url.endsWith('last-updated.txt')) return reply(now)
  if (url.endsWith('/groups')) return reply({ results: mode === 'empty' ? [] : [{ groupId: 1 }] })
  if (url.endsWith('/prices')) return reply({ results: [mode === 'renamed' ? renamed(tcgplayer) : tcgplayer] })
  if (mode === 'cardmarket-down') return new Response('', { status: 503 })
  if (mode === 'changed') return reply({ somethingElse: true })
  if (mode === 'nonsense') return reply({ createdAt: 'garbage', priceGuides: cardmarket })
  return reply({ createdAt: now, priceGuides: mode === 'empty' ? [] : mode === 'renamed' ? cardmarket.map(renamed) : cardmarket })
}
