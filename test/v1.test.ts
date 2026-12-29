/** Checks the v1 endpoints against answers recorded from the original api.pokemontcg.io on 2026-12-29. */
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { createApp } from '../src/app.ts'
import { loadStore } from '../src/load.ts'

type V1Card = { id: string; subtype?: string; setCode: string; number: string; hp?: string }
type Recorded = { name: string; path: string; status: number; error?: unknown; body?: unknown; count?: number; cards?: V1Card[]; codes?: string[]; key?: string; fields?: string[] }
const recorded = JSON.parse(await readFile(new URL('fixtures/original-v1.json', import.meta.url), 'utf8')) as Recorded[]
const app = createApp(await loadStore('original').then((store) => () => store))
const get = (path: string) => app(new Request(`http://localhost${path}`))

for (const expected of recorded) {
  test(`${expected.name}: ${expected.path}`, async () => {
    const response = get(expected.path)
    assert.equal(response.status, expected.status)
    const body = await response.json()
    if (expected.error ?? expected.body) assert.deepEqual(body, expected.error ?? expected.body)
    if (expected.key) for (const field of expected.fields!) assert.ok(field in body[expected.key], `missing ${field}`)
    if (expected.codes) for (const code of expected.codes) assert.ok(body.sets.some((set: { code: string }) => set.code === code), `missing set ${code}`)
    if (!expected.cards) return
    assert.equal(body.cards.length, expected.count)
    // The original returned matches in no particular order, so look each recorded card up by the same search.
    const all = new URL(`http://localhost${expected.path}`)
    all.searchParams.set('pageSize', '1000')
    const found = new Map(((await get(all.pathname + all.search).json()).cards as V1Card[]).map((card) => [card.id, card]))
    for (const { id, subtype, setCode, number, hp } of expected.cards) {
      const card = found.get(id)
      assert.ok(card, `missing ${id}`)
      assert.deepEqual([card.subtype, card.setCode, card.number, card.hp], [subtype, setCode, number, hp])
    }
  })
}

test('v1 dates put the month first', async () => {
  const { set } = await get('/v1/sets/base1').json()
  assert.equal(set.releaseDate, '01/09/1999')
  assert.match(set.updatedAt, /^\d\d\/\d\d\/\d{4} \d\d:\d\d:\d\d$/)
})
