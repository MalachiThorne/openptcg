import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import type { Socket } from 'node:net'
import { promisify } from 'node:util'
import { gzip } from 'node:zlib'
import { createApp, failure } from './app.ts'
import { openHistory } from './history.ts'
import { acceptsGzip, alreadyHas, etagOf } from './http.ts'
import { addressOf, createLimiter, tooMany } from './limit.ts'
import { loadStore } from './load.ts'
import { acceptPrices, applyPrices, cardmarketPriced, fetchCardmarket, fetchTcgplayer, readSaved, tcgplayerPriced, type Prices } from './prices.ts'
import { addressSetting, choiceSetting, numberSetting, pricesDir } from './settings.ts'

const port = numberSetting('PORT', 3000)
const publicUrl = addressSetting('PUBLIC_URL', `http://localhost:${port}`)
const images = choiceSetting('IMAGE_SOURCE', ['original', 'tcgdex'], 'original')
const downloadPrices = choiceSetting('PRICES', ['on', 'off'], 'on') === 'on'
const keepHistory = choiceSetting('HISTORY', ['on', 'off'], 'off') === 'on'
const priceFile = new URL('prices.json', pricesDir)
const HOUR = 60 * 60 * 1000

const store = await loadStore(images)
let prices: Prices = await readFile(priceFile, 'utf8').then(readSaved).catch((error: NodeJS.ErrnoException) => {
  if (error.code !== 'ENOENT') console.error('Saved prices could not be read, starting without them:', error.message)
  return {}
})
applyPrices(store, prices, publicUrl)

if (keepHistory) await mkdir(pricesDir, { recursive: true })
const history = keepHistory ? openHistory(fileURLToPath(new URL('history.db', pricesDir))) : undefined

/** Returns whether both shops updated. Each is independent: if one fails, the other still updates and the old prices stay. */
async function refreshPrices(): Promise<boolean> {
  const wanted = (key: 'tp' | 'cm') => new Set(Object.values(store.links).flatMap((link) => link[key] ?? []))
  const tp = wanted('tp'), cm = wanted('cm')
  const [tcgplayer, cardmarket] = await Promise.allSettled([
    fetchTcgplayer(tp, prices.tcgplayer).then((fresh) => acceptPrices(fresh, prices.tcgplayer, tp, tcgplayerPriced)),
    fetchCardmarket(cm).then((fresh) => acceptPrices(fresh, prices.cardmarket, cm, cardmarketPriced)),
  ])
  if (tcgplayer.status === 'rejected') console.error('TCGplayer price refresh failed:', tcgplayer.reason)
  if (cardmarket.status === 'rejected') console.error('Cardmarket price refresh failed:', cardmarket.reason)
  const updated = [tcgplayer, cardmarket].filter((result) => result.status === 'fulfilled').length
  if (updated === 0) return false
  prices = {
    tcgplayer: tcgplayer.status === 'fulfilled' ? tcgplayer.value : prices.tcgplayer,
    cardmarket: cardmarket.status === 'fulfilled' ? cardmarket.value : prices.cardmarket,
  }
  applyPrices(store, prices, publicUrl)
  await mkdir(pricesDir, { recursive: true })
  const temporary = new URL('prices.json.tmp', pricesDir)
  await writeFile(temporary, JSON.stringify(prices))
  await rename(temporary, priceFile)
  console.log(`Prices updated: TCGplayer ${prices.tcgplayer?.updatedAt ?? 'none'}, Cardmarket ${prices.cardmarket?.updatedAt ?? 'none'}`)
  // A full disk must not stop the prices themselves.
  await history?.saveToday(prices).catch((error) => console.error('Price history was not saved:', error))
  return updated === 2
}

const app = createApp(() => store, history)
const limiter = createLimiter(numberSetting('RATE_LIMIT', 0), numberSetting('MAX_VISITOR_MS', 5000))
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
  try {
    const request = read(incoming)
    const client = clientOf(incoming)
    const wait = request && new URL(request.url).pathname === '/health' ? 0 : limiter.wait(client)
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
    outgoing.writeHead(500, Object.fromEntries(response.headers)).end(await response.text())
  }
})
server.listen(port, () => {
  const address = server.address()
  console.log(`Serving ${store.cards.length} cards on port ${typeof address === 'object' ? address?.port : port}, public address ${publicUrl}`)
})

if (downloadPrices) {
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
