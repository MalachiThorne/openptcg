// Loaded into the server with --import: stands in for the two price downloads, so tests never use the network.
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { BROKEN, shopAnswer } from './shops.mjs'

const mode = process.env.FAKE_SHOPS
function reply({ status, text }) {
  if (mode === 'cut short') return new Response(text.slice(0, text.length / 2))
  // The connection is lost in the middle.
  if (mode === 'broken off') return new Response(new ReadableStream({ start(stream) { stream.enqueue(new TextEncoder().encode(text.slice(0, text.length / 2))); stream.error(new TypeError('terminated')) } }))
  return new Response(text, { status })
}
if (mode === 'silent') AbortSignal.timeout = ((real) => (ms) => real(ms / 1000))(AbortSignal.timeout)
globalThis.setTimeout = ((real) => (run, ms, ...rest) => real(run, ms >= 1500 && ms <= 6000 && (BROKEN.includes(mode) || mode === 'cardmarket-down') ? 1 : ms, ...rest))(globalThis.setTimeout)
/** With FAKE_HOURS, hours pass at once, or in as many milliseconds as it says. Says how many, and what was asked for. */
const fast = process.env.FAKE_HOURS !== undefined
if (fast) globalThis.setTimeout = ((real) => (run, ms, ...rest) => { const hours = ms / 3_600_000; if (hours >= 1) console.log(`Waited ${hours} h`); return real(run, hours >= 1 ? Number(process.env.FAKE_HOURS) || 50 : ms, ...rest) })(globalThis.setTimeout)
const cardmarket = JSON.parse(process.env.FAKE_CARDMARKET ?? '[]')
/** With FAKE_CLOSED, the shops answer once a file called "open" stands next to the prices. */
const opened = async () => { while (process.env.FAKE_CLOSED === 'on' && !existsSync(join(process.env.PRICES_DIR, 'open'))) await new Promise((resolve) => setTimeout(resolve, 20)) }
globalThis.fetch = async (input, init) => {
  await opened()
  const url = String(input)
  if (fast) console.log(`Asked for ${url.split('/').at(-1)}`)
  if (mode === 'down') throw new Error('network down')
  // Accepts the request and never answers, so only our own patience ends it.
  if (mode === 'silent') return new Promise((_, reject) => init?.signal?.addEventListener('abort', () => reject(init.signal.reason)))
  return reply(shopAnswer(url, mode, cardmarket))
}
