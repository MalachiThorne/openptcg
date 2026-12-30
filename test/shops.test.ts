import assert from 'node:assert/strict'
import { mkdtemp, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { tcgplayerGroup } from '../scripts/shops.ts'

test("a shop's list that was cut short is downloaded again, not kept", async (t) => {
  const cache = await mkdtemp(join(tmpdir(), 'openptcg-'))
  t.after(() => rm(cache, { recursive: true, force: true }))
  const answers = ['{"results":[{"produ', '{"results":[]}']
  t.mock.method(globalThis, 'fetch', async () => new Response(answers.shift()))
  await assert.rejects(tcgplayerGroup(cache, 1), /tcgcsv\.com.*JSON/)
  assert.deepEqual(await tcgplayerGroup(cache, 1), [])
  assert.deepEqual(await readdir(cache), ['tp_1.json'])
})
