import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createApp } from '../src/app.ts'
import { applyPrices } from '../src/prices.ts'
import { buildStore, type Dataset } from '../src/store.ts'
import type { CardSet, RawCard } from '../src/types.ts'

const set = (id: string, releaseDate: string, more: Partial<CardSet> = {}): CardSet => ({ id, name: id.toUpperCase(), series: 'Test', total: 3, legalities: { unlimited: 'Legal' }, releaseDate, updatedAt: '', images: { symbol: 's', logo: 'l' }, ...more })
const card = (id: string, name: string, more: Partial<RawCard> = {}): RawCard => ({ id, name, supertype: 'Pokémon', number: id.split('-')[1]!, images: { small: 's', large: 'l' }, ...more })
const base: Dataset = {
  sets: [set('b', '2020/01/01'), set('a', '2010/01/01', { printedTotal: 2 })],
  cards: {
    a: [card('a-10', 'Flabébé', { hp: '30' }), card('a-2', "Farfetch'd", { hp: '120', rules: ['One.', 'Two.'] })],
    b: [card('b-TG1', 'Mr. Mime', { hp: '60', attacks: [{ name: 'Slap', convertedEnergyCost: 0 }] })],
  },
}
const store = buildStore([base], { 'a-2': { tp: 1, cm: 2, reverse: 1 }, 'a-10': { cm: 2 } })
applyPrices(store, {
  tcgplayer: { updatedAt: '2027/03/02', products: { 1: { holofoil: { low: 1, mid: 2, high: 3, market: 2.5, directLow: null } } } },
  cardmarket: { updatedAt: '2027/03/02', products: { 2: { idProduct: 2, avg: 5, low: 1, trend: 4, avg1: null, 'avg-holo': 9 } } },
}, 'https://cards.example')
const app = createApp(() => store)
const get = async (path: string, init?: RequestInit) => { const r = app(new Request(`http://x${path}`, init)); return { status: r.status, headers: r.headers, body: r.status === 204 || r.status === 302 ? null : await r.json() } }
const jaApp = createApp(() => store, undefined, store)
const ids = async (q: string, rest = '') => (await get(`/v2/cards?q=${encodeURIComponent(q)}${rest}`)).body.data?.map((c: { id: string }) => c.id)

test('accents and case do not matter in searches', async () => {
  assert.deepEqual(await ids('name:flabebe'), ['a-10'])
  assert.deepEqual(await ids('supertype:POKEMON'), ['b-TG1', 'a-2', 'a-10'])
})
test('groups, negation and ranges combine', async () => {
  assert.deepEqual(await ids('(set.id:a OR set.id:b) -hp:[100 TO *]'), ['b-TG1', 'a-10'])
  assert.deepEqual(await ids('hp:{30 TO 120}'), ['b-TG1'])
  assert.deepEqual(await ids('NOT set.id:a'), ['b-TG1'])
  assert.deepEqual(await ids('supertype:pokemon NOT set.id:a'), await ids('supertype:pokemon -set.id:a'))
  assert.deepEqual(await ids('set.id:(a OR b) name:"mr. mime"'), ['b-TG1'])
})
test("a field that cards do not have matches nothing, not even JavaScript's own names", async () => {
  for (const field of ['nothing', 'toString', 'constructor.name', 'attacks.constructor.name', 'set.valueOf']) assert.deepEqual(await ids(`${field}:*`), [], field)
  for (const field of ['nothing', 'toString', 'constructor']) assert.deepEqual((await get(`/v1/cards?${field}=native`)).body.cards, [], field)
})
test('malformed input is a 400, never a crash', async () => {
  for (const q of ['name:', 'name:"x', '(name:x', 'name:x)', 'hp:[1 TO', 'hp:[1]', 'pikachu', '-', ':', '!', 'a:(', 'name:x OR']) assert.equal((await get(`/v2/cards?q=${encodeURIComponent(q)}`)).status, 400, q)
  for (const p of ['page=0', 'page=-1', 'pageSize=0']) assert.equal((await get(`/v2/cards?${p}`)).status, 400, p)
  assert.equal((await get('/v2/cards/%E0%A4%A')).status, 400)
})
test('a very deep or odd query cannot take the server down', async () => {
  assert.equal((await get(`/v2/cards?q=${'('.repeat(50_000)}`)).status, 400)
  assert.equal((await get(`/v2/cards?q=${'-'.repeat(50_000)}name:x`)).status, 400)
  const started = performance.now()
  await get(`/v2/cards?q=${encodeURIComponent(`name:${'*a'.repeat(40)}b`)}`)
  assert.ok(performance.now() - started < 1000)
})
test('fields the official SDKs need are always present', async () => {
  const { data } = (await get('/v2/cards/b-TG1')).body
  assert.deepEqual(data.legalities, { unlimited: 'Legal' })
  assert.deepEqual(data.attacks, [{ name: 'Slap', convertedEnergyCost: 0, cost: [], damage: '', text: '' }])
  assert.equal(data.set.printedTotal, 3)
})
test('prices use the original shape and link to the shop', async () => {
  const { data } = (await get('/v2/cards/a-2')).body
  assert.deepEqual(data.tcgplayer, { url: 'https://cards.example/prices/tcgplayer/a-2', updatedAt: '2027/03/02', prices: { holofoil: { low: 1, mid: 2, high: 3, market: 2.5, directLow: null } } })
  assert.equal(data.cardmarket.prices.averageSellPrice, 5)
  assert.equal(data.cardmarket.prices.avg1, 0)
  assert.equal(data.cardmarket.prices.reverseHoloSell, 9)
  assert.equal((await get('/v2/cards/a-10')).body.data.cardmarket.prices.reverseHoloSell, 0)
  assert.equal((await get('/prices/tcgplayer/a-2')).headers.get('location'), 'https://www.tcgplayer.com/product/1')
  assert.equal((await get('/prices/cardmarket/a-2')).headers.get('location'), 'https://www.cardmarket.com/en/Pokemon/Products?idProduct=2')
  assert.equal((await get('/prices/tcgplayer/a-10')).status, 404)
  assert.deepEqual(await ids('tcgplayer.prices.holofoil.market:[2 TO 3]'), ['a-2'])
})
test("each of Cardmarket's numbers ends up under its own name", () => {
  const row = { idProduct: 2, avg: 1, low: 2, trend: 3, avg1: 4, avg7: 5, avg30: 6, 'avg-holo': 7, 'low-holo': 8, 'trend-holo': 9, 'avg1-holo': 10, 'avg7-holo': 11, 'avg30-holo': 12 }
  const priced = buildStore([base], { 'a-2': { cm: 2, reverse: 1 } })
  applyPrices(priced, { cardmarket: { updatedAt: '2027/03/02', products: { 2: row } } }, '')
  assert.deepEqual(priced.cardById.get('a-2')!.cardmarket!.prices, {
    averageSellPrice: 1, lowPrice: 2, trendPrice: 3, germanProLow: 0, suggestedPrice: 0, reverseHoloSell: 7, reverseHoloLow: 8, reverseHoloTrend: 9, lowPriceExPlus: 2,
    avg1: 4, avg7: 5, avg30: 6, reverseHoloAvg1: 10, reverseHoloAvg7: 11, reverseHoloAvg30: 12,
  })
})
test('a price goes away when the shop no longer has the product', () => {
  const changing = buildStore([base], { 'a-2': { tp: 1, cm: 2 } }), price = { low: 1, mid: 1, high: 1, market: 1, directLow: null }, updatedAt = '2027/03/02'
  applyPrices(changing, { tcgplayer: { updatedAt, products: { 1: { normal: price } } }, cardmarket: { updatedAt, products: { 2: { idProduct: 2, avg: 1 } } } }, '')
  assert.ok(changing.cardById.get('a-2')!.tcgplayer && changing.cardById.get('a-2')!.cardmarket)
  applyPrices(changing, { tcgplayer: { updatedAt, products: {} }, cardmarket: { updatedAt, products: {} } }, '')
  assert.deepEqual([changing.cardById.get('a-2')!.tcgplayer, changing.cardById.get('a-2')!.cardmarket], [undefined, undefined])
})
test("a Cardmarket trend that the card's other prices rule out is not shown", () => {
  const few = buildStore([base], { 'a-2': { cm: 1, reverse: 1 }, 'a-10': { cm: 2, reverse: 1 }, 'b-TG1': { cm: 3, reverse: 1 } })
  applyPrices(few, { cardmarket: { updatedAt: '2027/01/01', products: {
    // ecard2-150 Nidoking and the reverse holo of ecard3-66 on 2027/01/01.
    1: { idProduct: 1, trend: 0.02, low: 199.9, avg7: 334.84, avg30: 835.77, 'trend-holo': 0.02, 'low-holo': 8.99, 'avg7-holo': 47.18, 'avg30-holo': 52.53 },
    2: { idProduct: 2, trend: 0.02, low: 0.02, avg7: 0.03, avg30: 5, 'trend-holo': 0.02, 'low-holo': 0.02, 'avg7-holo': 0.03, 'avg30-holo': 0.04 },
    // Without the averages nothing rules the trend out, and there is nothing to show in its place.
    3: { idProduct: 3, trend: 0.02, low: 9, avg7: null, avg30: null, 'trend-holo': 2, 'low-holo': 3, 'avg7-holo': 9, 'avg30-holo': 20 },
  } } }, '')
  const trends = (id: string) => { const { trendPrice, reverseHoloTrend } = few.cardById.get(id)!.cardmarket!.prices; return [trendPrice, reverseHoloTrend] }
  assert.deepEqual(trends('a-2'), [334.84, 47.18])
  assert.deepEqual(trends('a-10'), [0.02, 0.02], 'a card that really costs 2 cents')
  assert.deepEqual(trends('b-TG1'), [0.02, 2])
})
test('browsers can call it from any site, with an API key header', async () => {
  const preflight = await get('/v2/cards', { method: 'OPTIONS', headers: { 'Access-Control-Request-Headers': 'x-api-key' } })
  assert.equal(preflight.status, 204)
  assert.equal(preflight.headers.get('access-control-allow-headers'), 'x-api-key')
  assert.equal((await get('/v2/cards')).headers.get('access-control-allow-origin'), '*')
})
test('later datasets correct earlier ones without losing cards', () => {
  const layered = buildStore([base, { sets: [], cards: { a: [card('a-2', 'Fixed')] } }], {})
  assert.equal(layered.cardById.get('a-2')?.name, 'Fixed')
  assert.equal(layered.cards.length, 3)
})
test('a correction by hand wins over what a script found', () => {
  const corrected = buildStore([base], {}, 'original', [{ 'a-2': { artist: 'Script', rarity: 'Rare' } }, { 'a-2': { artist: 'Hand' } }])
  const { artist, rarity } = corrected.cardById.get('a-2')!
  assert.deepEqual([artist, rarity], ['Hand', 'Rare'])
})
test('v1 leaves out what a card does not have, also when the list is there but empty', async () => {
  const empty = createApp(() => buildStore([{ ...base, cards: { a: [card('a-2', 'Potion', { attacks: [], rules: [], types: [] })] } }], {}))
  assert.deepEqual(Object.keys(((await empty(new Request('http://x/v1/cards/a-2')).json()) as any).card), ['id', 'name', 'imageUrl', 'imageUrlHiRes', 'supertype', 'number', 'series', 'set', 'setCode'])
})
test('v1 keeps its own shape', async () => {
  const one = await get('/v1/cards/a-2')
  assert.equal(one.body.card.setCode, 'a')
  assert.equal(one.body.card.imageUrlHiRes, 'l')
  const many = await get('/v1/cards?name=farfetch|mime&hp=gte60')
  assert.deepEqual(many.body.cards.map((c: { id: string }) => c.id), ['b-TG1', 'a-2'])
  assert.equal(many.headers.get('total-count'), '2')
  assert.equal((await get('/v1/cards/none')).status, 404)
})
test('select keeps every field asked for, inside lists and two levels deep', async () => {
  const attacks = [{ name: 'Slap', damage: '' }], images = { symbol: 's', logo: 'l' }
  const holofoil = { low: 1, market: 2.5 }
  for (const [id, fields, wanted] of [
    ['b-TG1', ['attacks.name', 'attacks.damage'], { attacks }],
    ['b-TG1', ['set.images.symbol', 'set.images.logo'], { set: { images } }],
    ['b-TG1', ['set.name', 'set.images.logo', 'id'], { set: { name: 'B', images: { logo: 'l' } }, id: 'b-TG1' }],
    ['a-2', ['tcgplayer.prices.holofoil.low', 'tcgplayer.prices.holofoil.market'], { tcgplayer: { prices: { holofoil } } }],
    ['b-TG1', ['set', 'set.name'], { set: store.setById.get('b') }],
    ['b-TG1', ['nothing.at.all', 'id.more', 'name'], { name: 'Mr. Mime' }],
  ] as const) {
    for (const select of [fields.join(','), fields.toReversed().join(',')]) {
      assert.deepEqual((await get(`/v2/cards/${id}?select=${select}`)).body.data, wanted, select)
      assert.deepEqual((await get(`/v2/cards?q=id:${id}&select=${select}`)).body.data, [wanted], select)
      assert.deepEqual(((await jaApp(new Request(`http://x/ja/v2/cards/${id}?select=${select}`)).json()) as any).data, wanted, select)
    }
  }
})
test('a field written thousands of levels deep is only one that no card has', async () => {
  assert.deepEqual((await get(`/v2/cards/b-TG1?select=name,nothing${'.a'.repeat(6000)},set${'.a'.repeat(6000)}`)).body.data, { name: 'Mr. Mime', set: {} })
})
test('open ranges, dates and comparisons find what was meant, or are refused', async () => {
  const dated = (id: string, releaseDate: string, updatedAt: string) => ({ ...set(id, releaseDate), updatedAt })
  const few = buildStore([{
    sets: [dated('old', '2019/12/31', '2019/12/31 10:00:00'), dated('new', '2020/08/14', '2020/08/14 09:35:00'), dated('newer', '2021/03/01', '2021/03/01 08:00:00')],
    cards: {
      old: [card('old-1', 'Abra', { hp: '60', rarity: 'Common', attacks: [{ name: 'Hit', convertedEnergyCost: 0, damage: '20×' }] })],
      new: [card('new-2', 'Mew', { hp: '300', rarity: 'Rare', attacks: [{ name: 'Hit', convertedEnergyCost: 0, damage: '100' }] })],
      newer: [card('newer-TG04', 'Zubat', { hp: '340' })],
    },
  }], {})
  const ranges = createApp(() => few)
  const ask = async (q: string) => { const response = ranges(new Request(`http://x/v2/cards?q=${encodeURIComponent(q)}`)); return response.status === 200 ? ((await response.json()) as any).data.map((c: { name: string }) => c.name).sort().join(' ') : response.status }
  for (const [q, wanted] of [
    ['rarity:[* TO *]', 'Abra Mew'], ['name:[* TO *]', 'Abra Mew Zubat'], ['number:[* TO *]', 'Abra Mew Zubat'], ['nothing:[* TO *]', ''],
    ['set.releaseDate:[2020 TO *]', 'Mew Zubat'], ['set.releaseDate:[* TO 2020]', 'Abra Mew'], ['set.releaseDate:{2020 TO *}', 'Zubat'], ['set.releaseDate:[2020/08 TO 2020/12/31]', 'Mew'],
    ['set.releaseDate:[2020-08-14 TO 2020-08-14]', 'Mew'], ['set.releaseDate:>2020/08/14', 'Zubat'],
    ['set.updatedAt:["2020/08/14 09:35:00" TO *]', 'Mew Zubat'], ['set.updatedAt:{"2020/08/14 09:35:00" TO *}', 'Zubat'], ['set.updatedAt:[2020/08/14 TO 2020/08/14]', 'Mew'],
    ['hp:>=300', 'Mew Zubat'], ['hp:>300', 'Zubat'], ['hp:<=300', 'Abra Mew'], ['hp:<300', 'Abra'], ['hp:> 300', 'Zubat'], ['hp:(>60 <340)', 'Mew'], ['-hp:>=300', 'Abra'], ['hp:["60" TO "300"]', 'Abra Mew'],
    ['name:>=mew', 'Mew Zubat'], ['name:["a" TO m]', 'Abra'],
    ['number:[1 TO 10]', 'Abra Mew'], ['number:[1 TO *]', 'Abra Mew'], ['attacks.damage:[100 TO *]', 'Mew'], ['attacks.damage:>=10', 'Mew'],
    ['set.releaseDate:[2020/1/1 TO *]', 400], ['set.releaseDate:[5 TO *]', 400], ['set.releaseDate:>=yesterday', 400], ['name:nobodyatall set.releaseDate:[abc TO *]', 400],
    ['hp:>=', 400], ['hp:>=[1 TO 2]', 400], ['hp:["60 TO 70]', 400], ['hp:["60"TO 70]', 400], ['hp:[60 TO 70', 400], ['hp:[60 70]', 400], ['hp:[60 TO 70 80]', 400], ['hp:[ TO 70]', 400],
  ] as const) assert.equal(await ask(q), wanted, q)
})
