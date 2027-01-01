/** The server and the two shops: downloads that work, fail or make no sense, and the files that keep the prices. */
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { test } from 'node:test'
import { nextLook } from '../src/collect.ts'
import { acceptPrices } from '../src/prices.ts'
import { CARD, old, saved, start, today } from './server.ts'

test('a fresh start loads prices, saves them and reports them as current', async (t) => {
  const server = await start(t, { FAKE_SHOPS: 'good' })
  await server.until(/Prices updated/)
  const card = await server.card()
  assert.deepEqual(card.tcgplayer, { url: `https://cards.example/prices/tcgplayer/${CARD}`, updatedAt: today, prices: { holofoil: { low: 1, mid: 2, high: 3, market: 2.5, directLow: null } } })
  assert.equal(card.cardmarket.prices.averageSellPrice, 7)
  const health = await (await server.get('/health')).json() as any
  assert.deepEqual(health.prices, { tcgplayer: { updatedAt: today, stale: false }, cardmarket: { updatedAt: today, stale: false } })
  assert.equal((await server.get(`/prices/tcgplayer/${CARD}`)).status, 302)
  assert.ok(JSON.parse(await readFile(join(server.dir, 'prices.json'), 'utf8')).tcgplayer)
})

for (const mode of ['empty', 'down', 'renamed', 'cut short', 'broken off', 'a page', 'silent']) {
  test(`the last good prices stay when the shops' download is ${mode}`, async (t) => {
    const server = await start(t, { FAKE_SHOPS: mode }, saved)
    await server.until(/TCGplayer price refresh failed/)
    await server.until(/Cardmarket price refresh failed/)
    const card = await server.card()
    assert.deepEqual(card.tcgplayer.prices.holofoil, old)
    assert.equal(card.cardmarket.prices.averageSellPrice, 9)
    assert.equal(((await (await server.get('/health')).json()) as any).prices.tcgplayer.stale, true)
    assert.equal(await readFile(join(server.dir, 'prices.json'), 'utf8'), saved)
  })
}

test('a restart does not download again what is already saved', async (t) => {
  const prices = JSON.parse(saved)
  prices.tcgplayer.updatedAt = today
  const server = await start(t, { FAKE_SHOPS: 'good' }, JSON.stringify(prices))
  await server.until(/Prices updated/)
  const card = await server.card()
  assert.deepEqual(card.tcgplayer.prices.holofoil, old)
  assert.equal(card.cardmarket.prices.averageSellPrice, 7)
})

test('prices are looked for every 6 hours, and an hour after a problem', () => {
  const hour = 60 * 60 * 1000
  assert.deepEqual([nextLook(true), nextLook(false)], [6 * hour, hour])
})

test('the server keeps looking for prices, and downloads nothing from TCGplayer while its date is the same', async (t) => {
  const server = await start(t, { FAKE_SHOPS: 'good', FAKE_HOURS: 'on' })
  await server.until(/(Waited 6 h[^]*){3}/)
  const asked = (name: string) => server.log().split(`Asked for ${name}\n`).length - 1
  assert.ok(asked('last-updated.txt') >= 3)
  assert.deepEqual([asked('groups'), asked('prices')], [1, 1])
  const down = await start(t, { FAKE_SHOPS: 'down', FAKE_HOURS: 'on' })
  await down.until(/(Waited 1 h[^]*){2}/)
})

test('one shop changing its format does not stop the other', async (t) => {
  const server = await start(t, { FAKE_SHOPS: 'changed' }, saved)
  await server.until(/Prices updated/)
  const card = await server.card()
  assert.equal(card.tcgplayer.prices.holofoil.market, 2.5)
  assert.equal(card.cardmarket.prices.averageSellPrice, 9)
})

for (const damaged of ['{"tcgplayer":{"upd', 'null', '{"tcgplayer":{}}', '{"cardmarket":{"updatedAt":5,"products":[]}}']) {
  test(`a damaged price file does not stop the server from starting: ${damaged}`, async (t) => {
    const server = await start(t, { FAKE_SHOPS: 'good' }, damaged)
    await server.until(/Prices updated/)
    assert.equal((await server.card()).tcgplayer.prices.holofoil.market, 2.5)
  })
}

test('a damaged history does not stop the server, and the file stays as it is', async (t) => {
  const damaged = 'not a history '.repeat(500)
  const server = await start(t, { FAKE_SHOPS: 'good', HISTORY: 'on' }, undefined, damaged)
  await server.until(/Price history is off.*history\.db/)
  await server.until(/Prices updated/)
  assert.equal((await server.card()).tcgplayer.prices.holofoil.market, 2.5)
  assert.equal(((await (await server.get('/health')).json()) as any).history, false)
  assert.equal(await readFile(join(server.dir, 'history.db'), 'utf8'), damaged)
})

test('nonsense values and dates from a shop are not passed on', async (t) => {
  const server = await start(t, { FAKE_SHOPS: 'nonsense' }, saved)
  await server.until(/Cardmarket price refresh failed/)
  await server.until(/Prices updated/)
  const card = await server.card()
  assert.equal(card.tcgplayer.prices.holofoil.low, null)
  assert.equal(card.cardmarket.updatedAt, '2026/12/01')
})

test('a first download without any price is not saved', async (t) => {
  const server = await start(t, { FAKE_SHOPS: 'renamed' })
  await server.until(/TCGplayer price refresh failed/)
  await server.until(/Cardmarket price refresh failed/)
  const card = await server.card()
  assert.deepEqual([card.tcgplayer, card.cardmarket], [undefined, undefined])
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
