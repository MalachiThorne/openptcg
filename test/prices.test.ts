/** Which downloads are accepted, and when the next look is. */
import assert from 'node:assert/strict'
import { test } from 'node:test'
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
