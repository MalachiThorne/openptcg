import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { createHash, timingSafeEqual } from 'node:crypto'
import { mkdir } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import type { Socket } from 'node:net'
import { promisify } from 'node:util'
import { gzip } from 'node:zlib'
import { createApp, failure } from './app.ts'
import { downloadPrices, savedPrices, savePrices } from './collect.ts'
import { openHistory } from './history.ts'
import { acceptsGzip, alreadyHas, etagOf } from './http.ts'
import { addressOf, createLimiter, tooMany } from './limit.ts'
import { loadJapanese, loadStore } from './load.ts'
import { applyPrices } from './prices.ts'
import { addressSetting, choiceSetting, numberSetting, pricesDir, secretSetting } from './settings.ts'

const port = numberSetting('PORT', 3000)
const publicUrl = addressSetting('PUBLIC_URL', `http://localhost:${port}`)
const images = choiceSetting('IMAGE_SOURCE', ['original', 'tcgdex'], 'original')
const refreshDaily = choiceSetting('PRICES', ['on', 'off'], 'on') === 'on'
const keepHistory = choiceSetting('HISTORY', ['on', 'off'], 'off') === 'on'
const serveJapanese = choiceSetting('JAPANESE', ['on', 'off'], 'on') === 'on'
const HOUR = 60 * 60 * 1000

const store = await loadStore(images)
const japanese = serveJapanese ? await loadJapanese() : undefined
let prices = await savedPrices()
applyPrices(store, prices, publicUrl)

if (keepHistory) await mkdir(pricesDir, { recursive: true })
const history = keepHistory ? openHistory(fileURLToPath(new URL('history.db', pricesDir))) : undefined

/** Returns whether both shops updated. */
async function refreshPrices(): Promise<boolean> {
  const { prices: fresh, updated } = await downloadPrices(store.links, prices)
  if (updated === 0) return false
  prices = fresh
  applyPrices(store, prices, publicUrl)
  await savePrices(prices)
  // A full disk must not stop the prices themselves.
  await history?.saveToday(prices).catch((error) => console.error('Price history was not saved:', error))
  return updated === 2
}

const app = createApp(() => store, history, japanese)
const limiter = createLimiter(numberSetting('RATE_LIMIT', 0), numberSetting('MAX_VISITOR_MS', 5000))
const skipKey = secretSetting('SKIP_LIMIT_KEY')
const digest = (text: string) => createHash('sha256').update(text).digest()
/** Our own tests of a live server make more requests than a visitor may. Compared in constant time, so the key cannot be guessed letter by letter. */
const skipsLimit = (incoming: IncomingMessage) => skipKey !== undefined && timingSafeEqual(digest(String(incoming.headers['x-skip-limit-key'] ?? '')), digest(skipKey))
const ipHeader = process.env.CLIENT_IP_HEADER?.toLowerCase()
/** Behind a proxy every connection comes from the proxy, so the visitor's address is read from the header it sets. */
function clientOf(incoming: IncomingMessage): string {
  const header = ipHeader && incoming.headers[ipHeader]
  return (header && addressOf(String(header).split(',').at(-1)!.trim())) || (incoming.socket.remoteAddress ?? '')
}

/**
 * Answers one request at a time per connection. Without this, a client that sends hundreds at once
 * and never reads the answers makes the server hold all of them in memory.
 */
const MAX_WAITING = 20
const connections = new WeakMap<Socket, { waiting: number; last: Promise<unknown> }>()
async function takeTurn(socket: Socket, outgoing: ServerResponse): Promise<boolean> {
  const line = connections.get(socket) ?? { waiting: 0, last: Promise.resolve() }
  connections.set(socket, line)
  if (line.waiting >= MAX_WAITING) { socket.destroy(); return false }
  const before = line.last
  line.waiting++
  line.last = new Promise((resolve) => outgoing.once('close', resolve))
  await before
  line.waiting--
  return !socket.destroyed
}

/** Undefined when the visitor sent something that is not a proper request, such as the address "//". */
function read(incoming: IncomingMessage): Request | undefined {
  try {
    return new Request(new URL(incoming.url ?? '/', 'http://localhost'), { method: incoming.method, headers: incoming.headers as Record<string, string> })
  } catch {
    return undefined
  }
}

const compress = promisify(gzip)
const server = createServer(async (incoming, outgoing) => {
  if (!(await takeTurn(incoming.socket, outgoing))) return
  const request = read(incoming)
  const client = clientOf(incoming)
  const limited = (!request || new URL(request.url).pathname !== '/health') && !skipsLimit(incoming)
  const addLimit = (headers: Record<string, string>) => (limited ? Object.assign(headers, limiter.headers(client, headers['access-control-expose-headers'])) : headers)
  try {
    const wait = limited ? limiter.wait(client) : 0
    let started = performance.now()
    const response = wait > 0 ? tooMany(wait) : request ? app(request) : failure(400)
    limiter.spend(client, performance.now() - started)
    let body: Buffer = Buffer.from(await response.arrayBuffer())
    // Other visitors may have been served during that wait, so it is not counted.
    started = performance.now()
    const headers = Object.fromEntries(response.headers)
    headers.vary = 'Accept-Encoding'
    const gzipped = body.length > 1024 && acceptsGzip(String(incoming.headers['accept-encoding'] ?? ''))
    if (response.status === 200 && headers['cache-control'] !== 'no-store') {
      headers.etag = etagOf(body)
    }
    const unchanged = headers.etag !== undefined && alreadyHas(incoming.headers['if-none-match'], headers.etag)
    limiter.spend(client, performance.now() - started)
    addLimit(headers)
    if (unchanged) {
      delete headers['content-type']
      outgoing.writeHead(304, headers).end()
      return
    }
    if (gzipped) {
      body = await compress(body)
      headers['content-encoding'] = 'gzip'
    }
    if (response.status !== 204) headers['content-length'] = String(body.length)
    outgoing.writeHead(response.status, headers)
    outgoing.end(incoming.method === 'HEAD' ? undefined : body)
  } catch (error) {
    console.error(error)
    // Too late for another answer, so the visitor sees the connection close.
    if (outgoing.headersSent) { outgoing.destroy(); return }
    const response = failure(500)
    outgoing.writeHead(500, addLimit(Object.fromEntries(response.headers))).end(await response.text())
  }
})
server.listen(port, () => {
  const address = server.address()
  if (japanese) console.log(`Serving ${japanese.cards.length} Japanese cards at /ja/v2`)
  console.log(`Serving ${store.cards.length} cards on port ${typeof address === 'object' ? address?.port : port}, public address ${publicUrl}`)
})

if (refreshDaily) {
  const refresh = async (): Promise<void> => {
    const complete = await refreshPrices().catch((error) => { console.error('Price refresh failed:', error); return false })
    setTimeout(refresh, complete ? 24 * HOUR : HOUR).unref()
  }
  void refresh()
}
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    server.close(() => process.exit(0))
    setTimeout(() => process.exit(0), 5000).unref()
  })
}
