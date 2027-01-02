/** Today's prices on a card, the links to the shops, and /v2/cards/{id}/prices. Needs a server with prices. */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { everything, get, json, search } from './client.ts'

const health = await json('/health')
const priced = (await everything('/v2/cards')).filter((card) => card.tcgplayer || card.cardmarket)
const noPrices = !priced.length && 'this server has no prices', noHistory = !health.history && 'this server keeps no price history'
const day = (back: number) => new Date(Date.now() - back * 24 * 60 * 60 * 1000).toISOString().slice(0, 10).replaceAll('-', '/')

test('the prices of every card are from the day /health says', { skip: noPrices }, () => {
  for (const shop of ['tcgplayer', 'cardmarket'] as const) assert.deepEqual([...new Set(priced.flatMap((card) => card[shop]?.updatedAt ?? []))], [health.prices[shop].updatedAt].filter(Boolean), shop)
})

test('a price link leads to the shop', { skip: noPrices }, async () => {
  for (const [shop, host] of [['tcgplayer', 'tcgplayer.com'], ['cardmarket', 'cardmarket.com']] as const) {
    const card = priced.find((one) => one[shop])
    if (!card) continue
    const link = new URL(card[shop].url)
    assert.equal(link.pathname, `/prices/${shop}/${card.id}`)
    const response = await get(link.pathname)
    assert.equal(response.status, 302)
    assert.ok(new URL(response.headers.get('location')!).hostname.endsWith(host))
  }
})

test('a link to an unknown card or shop is a 404', async () => {
  for (const path of ['/prices/tcgplayer/none', '/prices/cardmarket/none', '/prices/ebay/base1-4', '/prices/tcgplayer/__proto__', '/prices/tcgplayer/SV3_ja-66']) assert.equal((await get(path)).status, 404, path)
  for (const path of ['/prices', '/prices/tcgplayer', '/prices/tcgplayer/base1-4/more']) assert.equal((await get(path, { undescribed: 'address' })).status, 404, path)
})

test('cards are found and sorted by price', { skip: noPrices }, async () => {
  const read = (card: any): number[] => Object.values<any>(card.tcgplayer?.prices ?? {}).flatMap((price) => price.market ?? [])
  const wanted = priced.filter((card) => card.tcgplayer?.prices.holofoil?.market >= 2)
  const found = await search('tcgplayer.prices.holofoil.market:[2 TO *]', '&orderBy=-tcgplayer.prices.holofoil.market')
  assert.equal(found.totalCount, wanted.length)
  const prices = found.data.map((card: any) => card.tcgplayer.prices.holofoil.market)
  assert.deepEqual(prices, prices.toSorted((a: number, b: number) => b - a))
  assert.ok(found.data.every((card: any) => read(card).length > 0))
})

const CARD = 'sv3-125'
const past = async (query = '') => (await json(`/v2/cards/${CARD}/prices${query}`)).data

test('past prices go back as many days as asked, 90 by default and at most 3660', { skip: noHistory }, async () => {
  for (const [query, days] of [['', 90], ['?days=', 90], ['?days=1', 1], ['?days=3660', 3660], ['?days=99999', 3660], [`?days=${'9'.repeat(400)}`, 3660]] as const) {
    const { id, from, to } = await past(query)
    assert.deepEqual([id, from, to], [CARD, day(days - 1), day(0)], query.slice(0, 20))
  }
})

test("today's price is the last of the past prices, each in the currency of its shop", { skip: noHistory || noPrices }, async () => {
  const { tcgplayer, cardmarket } = await past('?days=3660'), card = (await json(`/v2/cards/${CARD}`)).data
  assert.deepEqual([tcgplayer.currency, cardmarket.currency], ['USD', 'EUR'])
  for (const [kind, points] of Object.entries<any[]>(tcgplayer.prices)) {
    assert.deepEqual(points, points.toSorted((a, b) => (a.date < b.date ? -1 : 1)), kind)
    if (points.at(-1).date === card.tcgplayer.updatedAt) assert.equal(points.at(-1).price, card.tcgplayer.prices[kind].market, kind)
  }
  assert.ok(Object.keys(tcgplayer.prices).length > 0)
})

test('past prices of nothing, or over no days, are refused', { skip: noHistory }, async () => {
  for (const days of ['0', '-1', '1.5', 'x']) assert.equal((await get(`/v2/cards/${CARD}/prices?days=${days}`)).status, 400, days)
  for (const id of ['none', 'SV3_ja-66', '__proto__']) assert.equal((await get(`/v2/cards/${id}/prices`)).status, 404, id)
  assert.equal((await get(`/v2/cards/${CARD}/prices/more`, { undescribed: 'address' })).status, 404)
})

test('a server without a history has no such address', { skip: health.history && 'this server keeps a price history' }, async () => {
  assert.equal((await get(`/v2/cards/${CARD}/prices`)).status, 404)
})
