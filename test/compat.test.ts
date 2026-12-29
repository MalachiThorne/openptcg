/** Replays requests recorded from the original api.pokemontcg.io on 2026-12-29 and checks for the same answers. */
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { createApp } from '../src/app.ts'
import { loadStore } from '../src/load.ts'

type Recorded = { name: string; path: string; status: number; error?: unknown; totalCount?: number; page?: number; pageSize?: number; count?: number; ids?: string[]; list?: string[]; fields?: string[] }
const recorded = JSON.parse(await readFile(new URL('fixtures/original-api.json', import.meta.url), 'utf8')) as Recorded[]
const app = createApp(await loadStore('original', ['extra/']).then((store) => () => store))

/** Known differences, each on purpose. */
const DIFFERENT: Record<string, string> = {
  hp_hi: 'the original search index was missing HP for the newest sets, so it left cards out',
  hp_low: 'the original search index was missing HP for the newest sets, so it left cards out',
  not_kw: 'the original ignored the NOT keyword; here it works like "-"',
  price: 'prices change every day',
  sets_legal: 'the original never applied the 2025 and 2026 Standard rotations',
}

for (const expected of recorded) {
  test(`${expected.name}: ${decodeURIComponent(expected.path.replaceAll('+', ' '))}`, { skip: DIFFERENT[expected.name] }, async () => {
    const response = app(new Request(`http://localhost${expected.path}`))
    assert.equal(response.status, expected.status)
    assert.equal(response.headers.get('content-type'), 'application/json; charset=utf-8')
    const body = await response.json()
    if (expected.error) return assert.deepEqual(body, expected.error)
    if (expected.list) return assert.deepEqual(body.data, expected.list)
    if (expected.fields) return assert.deepEqual(Object.keys(body.data), expected.fields.filter((f) => f !== 'tcgplayer' && f !== 'cardmarket'))
    assert.deepEqual(Object.keys(body), ['data', 'page', 'pageSize', 'count', 'totalCount'])
    const { totalCount, page, pageSize, count } = expected
    assert.deepEqual({ totalCount: body.totalCount, page: body.page, pageSize: body.pageSize, count: body.count }, { totalCount, page, pageSize, count })
    if (expected.ids) assert.deepEqual(body.data.map((item: { id: string }) => item.id).sort(), [...expected.ids].sort())
  })
}

test('cards within a set keep the original number order', async () => {
  const expected = recorded.find((r) => r.name === 'order_num')!
  const body = await app(new Request(`http://localhost${expected.path}`)).json()
  assert.deepEqual(body.data.map((item: { id: string }) => item.id), expected.ids)
})
