import { createServer, STATUS_CODES, type IncomingMessage, type ServerResponse } from 'node:http'
import { createHash, timingSafeEqual } from 'node:crypto'
import { mkdir } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import type { Socket } from 'node:net'
import type { Duplex } from 'node:stream'
import { promisify } from 'node:util'
import { gzip } from 'node:zlib'
import { createApp, failure } from './app.ts'
import { downloadPrices, nextLook, savedPrices, savePrices } from './collect.ts'
import { openHistory, type History } from './history.ts'
import { acceptsGzip, alreadyHas, etagOf } from './http.ts'
import { addressOf, createLimiter, tooMany } from './limit.ts'
import { loadJapanese, loadStore } from './load.ts'
import { createMetrics, keepDays } from './metrics.ts'
import { applyPrices } from './prices.ts'
import { MAX_SEARCH_MS } from './query.ts'
import { addressSetting, choiceSetting, numberSetting, pricesDir, secretSetting } from './settings.ts'

const port = numberSetting('PORT', 3000)
const publicUrl = addressSetting('PUBLIC_URL', `http://localhost:${port}`)
const images = choiceSetting('IMAGE_SOURCE', ['original', 'tcgdex'], 'original')
const refreshRegularly = choiceSetting('PRICES', ['on', 'off'], 'on') === 'on'
const keepHistory = choiceSetting('HISTORY', ['on', 'off'], 'off') === 'on'
const serveJapanese = choiceSetting('JAPANESE', ['on', 'off'], 'on') === 'on'
const metricsPort = process.env.METRICS_PORT?.trim() ? numberSetting('METRICS_PORT', 0) : undefined
const metricsHost = process.env.METRICS_HOST?.trim() || '127.0.0.1'

const store = await loadStore(images)
const japanese = serveJapanese ? await loadJapanese() : undefined
let prices = await savedPrices()
applyPrices(store, prices, publicUrl)

/** A chart is less important than the cards, so without a usable file the server runs without a history. */
async function startHistory(): Promise<History | undefined> {
  const file = fileURLToPath(new URL('history.db', pricesDir))
  try {
    await mkdir(pricesDir, { recursive: true })
    return openHistory(file)
  } catch (error) {
    console.error(`Price history is off, because ${file} could not be opened. Nothing in it was changed. Repair or move it, then restart:`, error)
    return undefined
  }
}
const history = keepHistory ? await startHistory() : undefined

const metrics = metricsPort === undefined ? undefined : createMetrics(process.env.VERSION || 'dev')
const days = metrics && keepDays(metrics, new URL('usage/', pricesDir))
await days?.load()

/** Returns whether both shops updated. */
async function refreshPrices(): Promise<boolean> {
  const started = performance.now()
  const { prices: fresh, updated, ok } = await downloadPrices(store.links, prices)
  for (const shop of ['tcgplayer', 'cardmarket'] as const) metrics?.pull({ shop, ok: ok[shop], seconds: (performance.now() - started) / 1000 })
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
const connections = new WeakMap<Duplex, { waiting: number; last: Promise<unknown> }>()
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
  const arrived = performance.now()
  const request = read(incoming)
  const client = clientOf(incoming)
  const url = request && new URL(request.url)
  const ourTest = skipsLimit(incoming)
  // Before a page may send an API key, the browser asks with OPTIONS. Refusing that would hide the real answer from the page.
  const limited = url?.pathname !== '/health' && incoming.method !== 'OPTIONS' && !ourTest
  /** Our own tests are left out, or every release would look like a busy hour. */
  const count = (status: number, nothingFound = false) => {
    if (ourTest) return
    const ms = performance.now() - arrived
    metrics?.visit({ path: url?.pathname ?? '', status, ms, client, search: nothingFound ? url?.searchParams.get('q') : null, stopped: status === 400 && ms >= MAX_SEARCH_MS })
  }
  const addLimit = (headers: Record<string, string>) => (limited ? Object.assign(headers, limiter.headers(client, headers['access-control-expose-headers'])) : headers)
  try {
    const wait = limited ? limiter.wait(client) : 0
    if (limited && wait === 0) {
      limiter.hold(client)
      outgoing.once('close', () => limiter.release(client))
    }
    let started = performance.now()
    const response = wait > 0 ? tooMany(wait) : request ? app(request) : failure(400)
    if (limited) limiter.spend(client, performance.now() - started)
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
    if (limited) limiter.spend(client, performance.now() - started)
    addLimit(headers)
    if (unchanged) {
      delete headers['content-type']
      outgoing.writeHead(304, headers).end()
      count(304)
      return
    }
    // Only the empty answer is this short.
    const nothingFound = response.status === 200 && body.length < 200 && body.includes('"totalCount":0')
    if (gzipped) {
      body = await compress(body)
      headers['content-encoding'] = 'gzip'
    }
    if (response.status !== 204) headers['content-length'] = String(body.length)
    outgoing.writeHead(response.status, headers)
    outgoing.end(incoming.method === 'HEAD' ? undefined : body)
    count(response.status, nothingFound)
  } catch (error) {
    console.error(error)
    // Too late for another answer, so the visitor sees the connection close.
    if (outgoing.headersSent) { outgoing.destroy(); return }
    const response = failure(500)
    outgoing.writeHead(500, addLimit(Object.fromEntries(response.headers))).end(await response.text())
    count(500)
  }
})
const refused = new WeakSet<Duplex>()
/** Node refuses some requests before they reach us, such as an address of more than 16 KB, and by itself says nothing a web page can read. */
server.on('clientError', async (error: NodeJS.ErrnoException, socket) => {
  // Node reports the rest of the same request again.
  if (refused.has(socket)) return
  refused.add(socket)
  await connections.get(socket)?.last
  if (!socket.writable) { socket.destroy(); return }
  const response = failure(error.code === 'HPE_HEADER_OVERFLOW' ? 431 : error.code === 'ERR_HTTP_REQUEST_TIMEOUT' ? 408 : 400, { Connection: 'close' })
  const body = await response.text()
  const headers = [...response.headers, ['content-length', Buffer.byteLength(body)]].map(([name, value]) => `${name}: ${value}\r\n`).join('')
  socket.end(`HTTP/1.1 ${response.status} ${STATUS_CODES[response.status]}\r\n${headers}\r\n${body}`)
  // Closing while the visitor still sends would throw the answer away.
  setTimeout(() => socket.destroy(), 1000).unref()
})
// Stops holding answers for visitors who do not read them. Progress starts the time again, so a slow line still gets everything.
// The system reports progress only once its own buffer is partly empty, which can take a slow line a minute.
server.timeout = numberSetting('MAX_STALL_MS', 120_000)
server.listen(port, () => {
  const address = server.address()
  if (japanese) console.log(`Serving ${japanese.cards.length} Japanese cards at /ja/v2`)
  console.log(`Serving ${store.cards.length} cards on port ${typeof address === 'object' ? address?.port : port}, public address ${publicUrl}`)
})

if (metrics && days) {
  // A port of its own that only this computer can reach, so that the numbers stay private.
  const inside = createServer((incoming, outgoing) => {
    if (incoming.url === '/usage') { outgoing.setHeader('Content-Type', 'application/json').end(JSON.stringify(metrics.today())); return }
    if (incoming.url !== '/metrics') { outgoing.writeHead(404).end(); return }
    const shop = (shopPrices: { updatedAt: string; products: object } | undefined) => ({ updatedAt: shopPrices?.updatedAt, count: Object.keys(shopPrices?.products ?? {}).length })
    outgoing.setHeader('Content-Type', 'text/plain; version=0.0.4').end(metrics.text({ tcgplayer: shop(prices.tcgplayer), cardmarket: shop(prices.cardmarket) }))
  })
  inside.listen(metricsPort, metricsHost, () => {
    const address = inside.address()
    console.log(`Metrics on port ${typeof address === 'object' ? address?.port : metricsPort}`)
  })
  setInterval(() => void days.save(), 5 * 60 * 1000).unref()
}

if (refreshRegularly) {
  const refresh = async (): Promise<void> => {
    const complete = await refreshPrices().catch((error) => { console.error('Price refresh failed:', error); return false })
    setTimeout(refresh, nextLook(complete)).unref()
  }
  void refresh()
}
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    const saved = days?.save()
    server.close(async () => { await saved; process.exit(0) })
    setTimeout(() => process.exit(0), 5000).unref()
  })
}
