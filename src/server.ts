import { createServer, type IncomingMessage } from 'node:http'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { promisify } from 'node:util'
import { gzip } from 'node:zlib'
import { createApp } from './app.ts'
import { createLimiter, tooMany } from './limit.ts'
import { dataDir, loadStore } from './load.ts'
import { acceptPrices, applyPrices, fetchCardmarket, fetchTcgplayer, type Prices } from './prices.ts'

const port = Number(process.env.PORT ?? 3000)
const publicUrl = (process.env.PUBLIC_URL ?? `http://localhost:${port}`).replace(/\/$/, '')
const images = process.env.IMAGE_SOURCE === 'tcgdex' ? 'tcgdex' : 'original'
const priceFile = new URL('prices.json', dataDir)
const HOUR = 60 * 60 * 1000

const store = await loadStore(images)
let prices: Prices = await readFile(priceFile, 'utf8').then((text) => JSON.parse(text) as Prices).catch((error: NodeJS.ErrnoException) => {
  if (error.code !== 'ENOENT') console.error('Saved prices could not be read, starting without them:', error.message)
  return {}
})
applyPrices(store, prices, publicUrl)

/** Returns whether both shops updated. Each is independent: if one fails, the other still updates and the old prices stay. */
async function refreshPrices(): Promise<boolean> {
  const wanted = (key: 'tp' | 'cm') => new Set(Object.values(store.links).flatMap((link) => link[key] ?? []))
  const [tcgplayer, cardmarket] = await Promise.allSettled([
    fetchTcgplayer(wanted('tp')).then((fresh) => acceptPrices(fresh, prices.tcgplayer)),
    fetchCardmarket(wanted('cm')).then((fresh) => acceptPrices(fresh, prices.cardmarket)),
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
  await mkdir(dataDir, { recursive: true })
  const temporary = new URL('prices.json.tmp', dataDir)
  await writeFile(temporary, JSON.stringify(prices))
  await rename(temporary, priceFile)
  console.log(`Prices updated: TCGplayer ${prices.tcgplayer?.updatedAt ?? 'none'}, Cardmarket ${prices.cardmarket?.updatedAt ?? 'none'}`)
  return updated === 2
}

const app = createApp(() => store)
const limit = createLimiter(Number(process.env.RATE_LIMIT ?? 0))
const ipHeader = process.env.CLIENT_IP_HEADER?.toLowerCase()
/** Behind a proxy every connection comes from the proxy, so the visitor's address is read from the header it sets. */
function clientOf(incoming: IncomingMessage): string {
  const header = ipHeader && incoming.headers[ipHeader]
  return (header && String(header).split(',').at(-1)!.trim()) || (incoming.socket.remoteAddress ?? '')
}

const compress = promisify(gzip)
const server = createServer(async (incoming, outgoing) => {
  try {
    const request = new Request(new URL(incoming.url ?? '/', 'http://localhost'), { method: incoming.method, headers: incoming.headers as Record<string, string> })
    const wait = new URL(request.url).pathname === '/health' ? 0 : limit(clientOf(incoming))
    const response = wait > 0 ? tooMany(wait) : app(request)
    let body: Buffer = Buffer.from(await response.arrayBuffer())
    const headers = Object.fromEntries(response.headers)
    headers.vary = 'Accept-Encoding'
    if (body.length > 1024 && /\bgzip\b/.test(String(incoming.headers['accept-encoding'] ?? ''))) {
      body = await compress(body)
      headers['content-encoding'] = 'gzip'
    }
    if (response.status !== 204) headers['content-length'] = String(body.length)
    outgoing.writeHead(response.status, headers)
    outgoing.end(incoming.method === 'HEAD' ? undefined : body)
  } catch (error) {
    const bad = error instanceof TypeError
    if (!bad) console.error(error)
    outgoing.writeHead(bad ? 400 : 500).end()
  }
})
server.listen(port, () => {
  const address = server.address()
  console.log(`Serving ${store.cards.length} cards on port ${typeof address === 'object' ? address?.port : port}, public address ${publicUrl}`)
})

if (process.env.PRICES !== 'off') {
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
