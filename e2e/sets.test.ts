/** /v2/sets and /v2/sets/{id} */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { json } from './client.ts'
import { behavesAsList } from './list.ts'

behavesAsList('/v2/sets', { known: 'base1', word: 'base' })

const sets = async (q: string, more = '') => (await json(`/v2/sets?q=${encodeURIComponent(q)}${more}`)).data as any[]

test('sets are found by series, date, size and what is legal', async () => {
  for (const [q, fits] of Object.entries<(set: any) => boolean>({
    'series:base': (set) => set.series === 'Base',
    'ptcgoCode:BS': (set) => set.ptcgoCode === 'BS',
    'releaseDate:[2020 TO 2021]': (set) => /^202[01]/.test(set.releaseDate),
    'total:[200 TO *]': (set) => set.total >= 200,
    'legalities.standard:legal': (set) => set.legalities.standard === 'Legal',
    'legalities.standard:legal -series:"scarlet & violet"': (set) => set.legalities.standard === 'Legal' && set.series !== 'Scarlet & Violet',
  })) {
    const found = new Set((await sets(q)).map((set) => set.id))
    assert.ok(found.size > 0, q)
    for (const set of (await json('/v2/sets')).data) assert.equal(found.has(set.id), fits(set), `${q}: ${set.id}`)
  }
})

test('sets come oldest first, and newest first when asked', async () => {
  const dates = async (order: string) => (await json(`/v2/sets${order}`)).data.map((set: any) => set.releaseDate)
  const usual = await dates('')
  assert.deepEqual(usual, usual.toSorted())
  assert.deepEqual(await dates('?orderBy=releaseDate'), usual)
  assert.deepEqual(await dates('?orderBy=-releaseDate'), usual.toReversed())
})
