/** Runs the daily collection the way a scheduled job does, against stand-ins for both shops. */
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { Worker } from 'node:worker_threads'
import { gunzipSync } from 'node:zlib'
import { gapsIn } from '../src/collect.ts'
import { openHistory, type Shop } from '../src/history.ts'

const root = fileURLToPath(new URL('..', import.meta.url))
const fake = new URL('fixtures/fake-shops.mjs', import.meta.url).href
const links = JSON.parse(await readFile(join(root, 'mapping/links.json'), 'utf8')) as Record<string, { tp?: number; cm?: number }>
const { tp, cm } = links['sv3-125']!
const ago = (count: number) => new Date(Date.now() - count * 24 * 60 * 60 * 1000).toISOString().slice(0, 10).replaceAll('-', '/')
const today = ago(0)
const dash = (day: string) => day.replaceAll('/', '-')
/** The second product is one no card is linked to yet. */
const guide = [{ idProduct: cm, avg: 7, low: 1, trend: 5 }, { idProduct: 1, avg: 2, low: 1, trend: 2 }]

async function folder(t: TestContext): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'openptcg-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  return dir
}
const collect = (dir: string, env: Record<string, string>) => new Promise<{ code: number; log: string }>((resolve) => {
  execFile(process.execPath, ['--import', fake, 'scripts/collect-prices.ts'], { cwd: root, env: { ...process.env, PRICES_DIR: dir, FAKE_CARDMARKET: JSON.stringify(guide), ...env } },
    (error, stdout, stderr) => resolve({ code: error ? Number(error.code) : 0, log: stdout + stderr }))
})

function days(dir: string, shop: Shop): string[] {
  const history = openHistory(join(dir, 'history.db'))
  try { return history.days(shop) } finally { history.close() }
}

test("a day's prices, history and Cardmarket's whole file are saved, and a second run changes nothing", async (t) => {
  const dir = await folder(t)
  for (let run = 0; run < 2; run++) {
    const { code, log } = await collect(dir, { FAKE_SHOPS: 'good' })
    assert.equal(code, 0, log)
    const history = openHistory(join(dir, 'history.db'))
    assert.deepEqual(history.read('tcgplayer', tp!, today, today), { holofoil: [{ date: today, price: 2.5 }] })
    assert.deepEqual(history.read('cardmarket', cm!, today, today), { trendPrice: [{ date: today, price: 5 }] })
    history.close()
    const files = await readdir(join(dir, 'cardmarket'))
    assert.deepEqual(files, [`${today.replaceAll('/', '-')}.json.gz`])
    assert.deepEqual(JSON.parse(gunzipSync(await readFile(join(dir, 'cardmarket', files[0]!))).toString()).priceGuides, guide)
    assert.ok(JSON.parse(await readFile(join(dir, 'prices.json'), 'utf8')).cardmarket)
  }
})

test('a job that got nothing from a shop fails, and keeps the last good prices', async (t) => {
  const dir = await folder(t), saved = JSON.stringify({ tcgplayer: { updatedAt: '2026/12/01', products: { [tp!]: { holofoil: { low: 9, mid: 9, high: 9, market: 9, directLow: null } } } } })
  await writeFile(join(dir, 'prices.json'), saved)
  const { code, log } = await collect(dir, { FAKE_SHOPS: 'down' })
  assert.equal(code, 1, log)
  assert.match(log, /TCGplayer price refresh failed/)
  assert.match(log, /Cardmarket price refresh failed/)
  assert.equal(await readFile(join(dir, 'prices.json'), 'utf8'), saved)
})

test('one shop that is down makes the job fail, and the other is still saved', async (t) => {
  const dir = await folder(t), { code, log } = await collect(dir, { FAKE_SHOPS: 'cardmarket-down' })
  assert.equal(code, 1, log)
  assert.deepEqual(days(dir, 'tcgplayer'), [today])
  assert.deepEqual(days(dir, 'cardmarket'), [])
})

test("Cardmarket's file is kept even when its prices are refused, and a fuller one replaces it", async (t) => {
  const dir = await folder(t), file = join(dir, 'cardmarket', `${dash(today)}.json.gz`)
  assert.equal((await collect(dir, { FAKE_SHOPS: 'renamed' })).code, 1)
  assert.equal(JSON.parse(gunzipSync(await readFile(file)).toString()).priceGuides[0].new_avg, 7)
  const more = Array.from({ length: 500 }, (_, i) => ({ idProduct: i + 2, avg: i, trend: i }))
  assert.equal((await collect(dir, { FAKE_SHOPS: 'good', FAKE_CARDMARKET: JSON.stringify([...guide, ...more]) })).code, 0)
  assert.equal(JSON.parse(gunzipSync(await readFile(file)).toString()).priceGuides.length, 502)
})

test('prices that stopped changing make the job fail', async (t) => {
  const { code, log } = await collect(await folder(t), { FAKE_SHOPS: 'old' })
  assert.equal(code, 1, log)
  assert.match(log, /TCGplayer's newest prices are from .*Cardmarket's newest prices are from/)
})

test('a damaged history makes the job fail, and the file stays as it is', async (t) => {
  const dir = await folder(t), damaged = 'not a history '.repeat(500)
  await writeFile(join(dir, 'history.db'), damaged)
  const { code, log } = await collect(dir, { FAKE_SHOPS: 'good' })
  assert.equal(code, 1, log)
  assert.equal(await readFile(join(dir, 'history.db'), 'utf8'), damaged)
})

test('a server and the job can save at the same moment', async (t) => {
  const dir = await folder(t), file = join(dir, 'history.db')
  openHistory(file).close()
  const code = `import { workerData } from 'node:worker_threads'
    const { openHistory } = await import(workerData.module), history = openHistory(workerData.file)
    for (let day = 10; day < 25; day++) await history.save(workerData.shop, new Map([['2026/12/' + day, Array.from({ length: 1000 }, (_, product) => ({ product, kind: 'normal', price: 1 }))]]))`
  await Promise.all((['tcgplayer', 'cardmarket'] as const).map((shop) => new Promise<void>((resolve, reject) => {
    new Worker(new URL(`data:text/javascript,${encodeURIComponent(code)}`), { workerData: { module: new URL('../src/history.ts', import.meta.url).href, file, shop } }).on('error', reject).on('exit', () => resolve())
  })))
  assert.deepEqual([days(dir, 'tcgplayer').length, days(dir, 'cardmarket').length], [15, 15])
})

const sevenZip = ['C:/Program Files/7-Zip/7z.exe', '/usr/bin/7zz', '/usr/bin/7z', '/opt/homebrew/bin/7zz'].find(existsSync)
const products = [...new Set(Object.values(links).flatMap((link) => link.tp ?? []))].slice(0, 1100)
/** Puts one day in the archive folder, as tcgcsv.com packs it. Hardly any prices means that the day is of no use. */
async function archive(dir: string, day: string, prices: number): Promise<void> {
  const group = join(dir, 'pack', dash(day), '3', '1')
  await mkdir(group, { recursive: true })
  await mkdir(join(dir, 'archive'), { recursive: true })
  await writeFile(join(group, 'prices'), JSON.stringify({ results: products.slice(0, prices).map((productId) => ({ productId, subTypeName: 'Normal', marketPrice: 4 })) }))
  await promisify(execFile)(sevenZip!, ['a', join(dir, 'archive', `${dash(day)}.7z`), dash(day)], { cwd: join(dir, 'pack') })
}

test('missed TCGplayer days are filled, and a lost day fails the job once, not every day', { skip: !sevenZip && 'needs 7-Zip' }, async (t) => {
  const dir = await folder(t), history = openHistory(join(dir, 'history.db'))
  await history.save('tcgplayer', new Map([[ago(12), []], ...[9, 8, 7, 6, 5, 4, 3, 2, 1].map((n) => [ago(n), []] as const)]))
  await history.save('cardmarket', new Map([[ago(2), []]]))
  history.close()
  await archive(dir, ago(11), 1100)
  await archive(dir, ago(10), 5)
  const env = { FAKE_SHOPS: 'good', ARCHIVE_DIR: join(dir, 'archive') }
  const first = await collect(dir, env)
  assert.equal(first.code, 1, first.log)
  assert.match(first.log, new RegExp(`TCGplayer has no prices for ${ago(10)}; Cardmarket has no prices for ${ago(1)}`))
  const after = openHistory(join(dir, 'history.db'))
  assert.deepEqual(after.read('tcgplayer', products[0]!, ago(11), ago(10)), { normal: [{ date: ago(11), price: 4 }] })
  after.close()
  const second = await collect(dir, env)
  assert.equal(second.code, 0, second.log)
})

test('missed days are those between the first and last saved day', () => {
  assert.deepEqual(gapsIn([]), [])
  assert.deepEqual(gapsIn(['2026/12/30']), [])
  assert.deepEqual(gapsIn(['2026/12/28', '2026/12/31', '2027/01/02']), ['2026/12/29', '2026/12/30', '2027/01/01'])
})
