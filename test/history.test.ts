import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { Worker } from 'node:worker_threads'
import { createApp } from '../src/app.ts'
import { openHistory } from '../src/history.ts'
import { loadStore } from '../src/load.ts'

const store = await loadStore('original')
const CARD = 'sv3-125', product = store.links[CARD]!.tp!, cardmarketProduct = store.links[CARD]!.cm!
const ago = (days: number) => new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString().slice(0, 10).replaceAll('-', '/')

async function open(t: TestContext) {
  const folder = await mkdtemp(join(tmpdir(), 'openptcg-'))
  const file = join(folder, 'history.db'), history = openHistory(file)
  t.after(async () => { try { history.close() } catch { /* the test closed it */ } await rm(folder, { recursive: true, force: true }) })
  return { history, file }
}

test('prices come back in order, across months, and only for the days asked for', async (t) => {
  const { history } = await open(t)
  const price = (amount: number) => [{ product: 1, kind: 'holofoil', price: amount }]
  await history.save('tcgplayer', new Map([['2026/02/01', price(3)], ['2025/12/31', price(1.15)], ['2026/01/31', price(2.35)]]))
  assert.deepEqual(history.read('tcgplayer', 1, '2025/12/31', '2026/02/28'), { holofoil: [{ date: '2025/12/31', price: 1.15 }, { date: '2026/01/31', price: 2.35 }, { date: '2026/02/01', price: 3 }] })
  assert.deepEqual(history.read('tcgplayer', 1, '2026/01/01', '2026/01/31'), { holofoil: [{ date: '2026/01/31', price: 2.35 }] })
  assert.deepEqual(history.read('tcgplayer', 1, '2025/12/31', '2026/01/30'), { holofoil: [{ date: '2025/12/31', price: 1.15 }] })
  assert.deepEqual(history.read('cardmarket', 1, '2025/12/31', '2026/02/28'), {})
  assert.deepEqual(history.read('tcgplayer', 2, '2025/12/31', '2026/02/28'), {})
})

test('saving a day again, or another day of the month, keeps the rest', async (t) => {
  const { history, file } = await open(t)
  await history.save('tcgplayer', new Map([['2026/12/01', [{ product: 1, kind: 'normal', price: 5 }]]]))
  await history.save('tcgplayer', new Map([['2026/12/02', [{ product: 1, kind: 'normal', price: 6 }]]]))
  await history.save('tcgplayer', new Map([['2026/12/02', [{ product: 1, kind: 'normal', price: 7 }]]]))
  const again = openHistory(file)
  assert.deepEqual(again.read('tcgplayer', 1, '2026/12/01', '2026/12/31').normal, [{ date: '2026/12/01', price: 5 }, { date: '2026/12/02', price: 7 }])
  assert.deepEqual([again.has('tcgplayer', '2026/12/02'), again.has('tcgplayer', '2026/12/03'), again.has('cardmarket', '2026/12/02')], [true, false, false])
  again.close()
})

test('two programs can open the history at the same moment, many times over', async (t) => {
  const folder = await mkdtemp(join(tmpdir(), 'openptcg-')), file = join(folder, 'history.db')
  t.after(() => rm(folder, { recursive: true, force: true }))
  const code = `import { workerData } from 'node:worker_threads'
    const { openHistory } = await import(workerData.module)
    for (let i = 0; i < 300; i++) openHistory(workerData.file).close()`
  await Promise.all([1, 2].map(() => new Promise<void>((resolve, reject) => {
    new Worker(new URL(`data:text/javascript,${encodeURIComponent(code)}`), { workerData: { module: new URL('../src/history.ts', import.meta.url).href, file } }).on('error', reject).on('exit', () => resolve())
  })))
})

test('a damaged file is refused, let go of and left as it is', async (t) => {
  const { history, file } = await open(t)
  await history.save('tcgplayer', new Map([['2026/12/01', Array.from({ length: 1000 }, (_, product) => ({ product, kind: 'normal', price: 5 }))]]))
  history.close()
  const whole = await readFile(file)
  for (const damaged of [Buffer.from('not a history '.repeat(500)), whole.subarray(0, whole.length / 2)]) {
    await writeFile(file, damaged)
    assert.throws(() => openHistory(file), /not a database|malformed/)
    assert.deepEqual(await readFile(file), damaged)
  }
  await rm(file)
})

test('a broken Cardmarket trend leaves a gap in the history, not a fall to 2 cents', async (t) => {
  const { history } = await open(t)
  const day = (date: string, trend: number, foil: number) => history.saveToday({ cardmarket: { updatedAt: date, products: {
    1: { idProduct: 1, trend, low: 199.9, avg7: 334.84, avg30: 835.77, 'trend-holo': foil, 'low-holo': 8.99, 'avg7-holo': 47.18, 'avg30-holo': 52.53 },
    2: { idProduct: 2, trend: 0.02, low: 0.02, avg7: 0.03, avg30: 0.05 },
  } } })
  await day('2026/12/30', 340, 0.02)
  await day('2026/12/31', 0.02, 50)
  const read = (product: number) => history.read('cardmarket', product, '2026/12/01', '2026/12/31')
  assert.deepEqual(read(1), { reverseHoloTrend: [{ date: '2026/12/31', price: 50 }], trendPrice: [{ date: '2026/12/30', price: 340 }] })
  assert.deepEqual(read(2), { trendPrice: [{ date: '2026/12/30', price: 0.02 }, { date: '2026/12/31', price: 0.02 }] }, 'a card that really costs 2 cents')
})

test('the API gives the last days of a card, in both currencies', async (t) => {
  const { history } = await open(t)
  const holofoil = (market: number | null) => ({ low: 1, mid: 1, high: 1, market, directLow: null })
  await history.saveToday({
    tcgplayer: { updatedAt: ago(0), products: { [product]: { holofoil: holofoil(12.5), normal: holofoil(null) } } },
    cardmarket: { updatedAt: ago(1), products: { [cardmarketProduct]: { idProduct: cardmarketProduct, trend: 9.75, 'trend-holo': 4 } } },
  })
  await history.save('tcgplayer', new Map([[ago(100), [{ product, kind: 'holofoil', price: 8 }]]]))
  const app = createApp(() => store, history)
  const get = async (path: string) => { const response = app(new Request(`http://x/v2/cards/${path}`)); return { status: response.status, body: await response.json() as any } }
  const { body } = await get(`${CARD}/prices`)
  assert.deepEqual(body.data, {
    id: CARD, from: ago(89), to: ago(0),
    tcgplayer: { currency: 'USD', prices: { holofoil: [{ date: ago(0), price: 12.5 }] } },
    // This card has no reverse holo version, so Cardmarket's price for one is left out.
    cardmarket: { currency: 'EUR', prices: { trendPrice: [{ date: ago(1), price: 9.75 }] } },
  })
  assert.equal((await get(`${CARD}/prices?days=101`)).body.data.tcgplayer.prices.holofoil.length, 2)
  assert.deepEqual((await get(`${CARD}/prices?days=1`)).body.data.cardmarket.prices, {})
  assert.deepEqual(await Promise.all(['none/prices', `${CARD}/prices?days=0`, `${CARD}/prices?days=x`, `${CARD}/prices/more`, `${CARD}/other`].map(async (path) => (await get(path)).status)), [404, 400, 400, 404, 404])
})

test('without HISTORY=on the address does not exist', () => {
  assert.equal(createApp(() => store)(new Request(`http://x/v2/cards/${CARD}/prices`)).status, 404)
})
