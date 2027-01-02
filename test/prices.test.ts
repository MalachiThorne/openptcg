/** Which downloads are accepted, and when the next look is. */
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { test } from 'node:test'
import { promisify } from 'node:util'
import { nextLook } from '../src/collect.ts'
import { acceptPrices } from '../src/prices.ts'
import { today } from './server.ts'

test('prices are looked for every 6 hours, and an hour after a problem', () => {
  const hour = 60 * 60 * 1000
  assert.deepEqual([nextLook(true), nextLook(false)], [6 * hour, hour])
})

test('a download missing part of the shop does not replace the old prices', () => {
  const list = (priced: number, unpriced = 0) => ({ updatedAt: today, products: Object.fromEntries(Array.from({ length: priced + unpriced }, (_, i) => [i, { price: i < priced ? 1 : null }])) })
  const wanted = (n: number) => new Set(Array.from({ length: n }, (_, i) => i))
  const accept = (fresh: ReturnType<typeof list>, before: ReturnType<typeof list>, n = 100) => acceptPrices(fresh, before, wanted(n), (product) => product.price !== null)
  assert.throws(() => accept(list(50), list(100)), /Only 50 products with a price, 100 before/)
  assert.throws(() => accept(list(50, 50), list(100)), /Only 50 products with a price, 100 before/)
  assert.ok(accept(list(95), list(100)))
  assert.ok(accept(list(60, 40), list(60, 40)), 'a product without a price is normal')
  assert.ok(accept(list(50), list(100), 50), 'products we no longer link to do not count')
})

test('the shops are asked at the address that was set, and tcgcsv.com one request at a time with a pause in between', async (t) => {
  const asked: { url: string; from: number; to: number }[] = []
  const shop = createServer((request, response) => {
    const entry = { url: request.url!, from: performance.now(), to: 0 }
    asked.push(entry)
    setTimeout(() => {
      entry.to = performance.now()
      response.end(entry.url.endsWith('.txt') ? '2027-01-01T20:00:00Z' : JSON.stringify(entry.url.endsWith('/groups') ? { results: [1, 2, 3].map((groupId) => ({ groupId })) } : entry.url === '/guide' ? { createdAt: '2027-01-02', priceGuides: [] } : { results: [] }))
    }, 20)
  }).listen(0, '127.0.0.1')
  await new Promise((resolve) => shop.once('listening', resolve))
  t.after(() => { shop.closeAllConnections(); shop.close() })
  const address = `http://127.0.0.1:${(shop.address() as AddressInfo).port}`
  const code = `const { fetchTcgplayer, fetchCardmarket } = await import(${JSON.stringify(new URL('../src/prices.ts', import.meta.url).href)}); await fetchTcgplayer(new Set()); console.log((await fetchCardmarket(new Set())).prices.updatedAt)`
  const { stdout } = await promisify(execFile)(process.execPath, ['--input-type=module', '-e', code], { env: { ...process.env, TCGCSV_URL: address, CARDMARKET_URL: `${address}/guide` } })
  assert.equal(stdout.trim(), '2027/01/02')
  assert.deepEqual(asked.map(({ url }) => url), ['/last-updated.txt', '/tcgplayer/3/groups', ...[1, 2, 3].map((group) => `/tcgplayer/3/${group}/prices`), '/guide'])
  // The clocks of two programs can differ by a few milliseconds.
  for (const [i, { from }] of asked.slice(1, 5).entries()) assert.ok(from - asked[i]!.to >= 95, `${asked[i + 1]!.url} came ${Math.round(from - asked[i]!.to)} ms after the answer before`)
})
