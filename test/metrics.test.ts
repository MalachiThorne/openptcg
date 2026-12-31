import assert from 'node:assert/strict'
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { pathToFileURL } from 'node:url'
import { createMetrics, keepDays, percentile, routeOf, type Visit } from '../src/metrics.ts'

const visit = (change: Partial<Visit> = {}): Visit => ({ path: '/v2/cards', status: 200, ms: 20, client: '203.0.113.1', ...change })

test('addresses are counted under a few fixed names', () => {
  const names = {
    '/v2/cards': 'card search', '/v2/cards/sv3-125': 'card', '/v2/cards/sv3-125/prices': 'price history', '/v2/sets/': 'set search', '/v2/sets/sv3': 'set',
    '/v2/types': 'lists', '/v1/cards': 'v1', '/prices/tcgplayer/sv3-125': 'price link', '/health': 'health', '/ja/v2/cards': 'card search (ja)', '/ja/v2/cards/SV3_ja-66': 'card (ja)',
    '/': 'other', '/wp-login.php': 'other', '/v2/made-up': 'other', '/v2/sets/a/b': 'other', '/v2/cards/a/b/c': 'other', '/ja/v1/cards': 'other', '/ja/made-up': 'other',
  }
  for (const [path, name] of Object.entries(names)) assert.equal(routeOf(path), name, path)
})

test('the slowest answers show in p95 and p99', () => {
  const metrics = createMetrics('test')
  for (let i = 1; i <= 100; i++) metrics.visit(visit({ ms: i <= 90 ? 4 : i <= 98 ? 80 : 900 }))
  const times = metrics.today().times['card search']!
  const [p50, p95, p99] = [0.5, 0.95, 0.99].map((share) => percentile(times, share)!)
  assert.ok(p50! > 2 && p50! <= 5, `p50 ${p50}`)
  assert.ok(p95! > 50 && p95! <= 100, `p95 ${p95}`)
  assert.ok(p99! > 500 && p99! <= 1000, `p99 ${p99}`)
  assert.equal(percentile([], 0.5), null)
  metrics.visit(visit({ path: '/v2/sets', ms: 60_000 }))
  assert.equal(percentile(metrics.today().times['set search']!, 0.99), 5000)
})

test('Prometheus can read the numbers', () => {
  const metrics = createMetrics('1.0"\n')
  metrics.visit(visit()); metrics.visit(visit({ status: 400, ms: 1200, stopped: true }))
  metrics.pull({ shop: 'tcgplayer', ok: true, seconds: 3 }); metrics.pull({ shop: 'cardmarket', ok: false, seconds: 3 })
  const text = metrics.text({ tcgplayer: { updatedAt: '2027/01/05', count: 7 }, cardmarket: { count: 0 } })
  for (const line of ['openptcg_info{version="1.0__"} 1', 'openptcg_requests_total{route="card search",status="400"} 1', 'openptcg_request_seconds_bucket{route="card search",le="0.025"} 1',
    'openptcg_request_seconds_bucket{route="card search",le="+Inf"} 2', 'openptcg_request_seconds_count{route="card search"} 2', 'openptcg_request_seconds_sum{route="card search"} 1.22', 'openptcg_stopped_searches_total 1', 'openptcg_visitors_today 1',
    'openptcg_price_pulls_total{shop="cardmarket",result="failed"} 1', 'openptcg_prices{shop="tcgplayer"} 7', `openptcg_prices_date_timestamp_seconds{shop="tcgplayer"} ${Date.UTC(2027, 0, 5) / 1000}`]) assert.ok(text.includes(line + '\n'), line)
  assert.doesNotMatch(text, /last_success_timestamp_seconds\{shop="cardmarket"|NaN|undefined|203\.0\.113/)
  for (const line of text.trimEnd().split('\n')) assert.match(line, /^(# (HELP|TYPE) [a-z0-9_]+ .+|[a-z0-9_]+(\{[^{}]*\})? -?[\d.e+-]+)$/)
})

test('a visitor counts once a day, and is never stored', () => {
  let time = new Date('2027-01-05T10:00:00Z')
  const metrics = createMetrics('test', () => time)
  for (const client of ['203.0.113.1', '203.0.113.1', '203.0.113.2']) metrics.visit(visit({ client }))
  metrics.visit(visit({ path: '/health', client: '203.0.113.9' }))
  assert.equal(metrics.today().visitors, 2)
  assert.doesNotMatch(JSON.stringify(metrics.today()), /203\.0/)
  time = new Date('2027-01-06T00:00:01Z')
  metrics.visit(visit())
  assert.deepEqual([metrics.today().date, metrics.today().visitors], ['2027-01-06', 1])
  assert.deepEqual(metrics.takeFinished().map((day) => [day.date, day.visitors, day.requests]), [['2027-01-05', 2, { 'card search': { 200: 3 } }]])
  assert.deepEqual(metrics.takeFinished(), [])
})

test('only searches that several people made are kept', () => {
  const metrics = createMetrics('test')
  const search = (text: string, client: string) => metrics.visit(visit({ search: text, client }))
  for (let i = 0; i < 9; i++) search('name:"my own name"', '203.0.113.1')
  search(' name:pikablu ', '203.0.113.1'); search('name:pikablu', '203.0.113.2')
  assert.deepEqual(metrics.today().nothingFound, {})
  search('name:pikablu', '203.0.113.3'); search('name:pikablu', '203.0.113.3')
  assert.deepEqual(metrics.today().nothingFound, { 'name:pikablu': 4 })
  const later = createMetrics('test')
  later.resume(metrics.today())
  later.visit(visit({ search: 'name:pikablu' }))
  assert.deepEqual(later.today().nothingFound, { 'name:pikablu': 5 })
})

test('a day goes on after a restart', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'openptcg-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const folder = pathToFileURL(join(dir, 'usage') + '/')
  let time = new Date('2027-01-05T10:00:00Z')
  const run = async () => { const metrics = createMetrics('test', () => time), days = keepDays(metrics, folder); await days.load(); return { metrics, days } }
  const first = await run()
  first.metrics.visit(visit()); first.metrics.visit(visit({ client: '203.0.113.2' }))
  await first.days.save()
  const second = await run()
  second.metrics.visit(visit())
  assert.deepEqual([second.metrics.today().requests, second.metrics.today().visitors], [{ 'card search': { 200: 3 } }, 2])
  time = new Date('2027-01-06T10:00:00Z')
  await second.days.save()
  assert.deepEqual((await readdir(join(dir, 'usage'))).sort(), ['2027-01-05.json', '2027-01-06.json'])
  const saved = JSON.parse(await readFile(join(dir, 'usage/2027-01-05.json'), 'utf8'))
  assert.equal(saved.requests['card search'][200], 3)
  assert.ok(saved.speed['card search'].p95 > 10)
})
