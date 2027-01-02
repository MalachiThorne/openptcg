/** A history that a program was writing when it was killed, and one damaged in the middle. They look into the file, so they belong to this way of keeping it. */
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { openHistory } from '../src/history.ts'
import { CARD, old, saved, start } from './server.ts'

const folder = async (t: TestContext) => {
  const dir = await mkdtemp(join(tmpdir(), 'openptcg-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  return dir
}

test('a program killed while it saves a day of history loses nothing, and the day is saved again', async (t) => {
  const file = join(await folder(t), 'history.db'), products = 30_000
  const all = (price: number) => Array.from({ length: products }, (_, product) => ({ product, kind: 'normal', price }))
  const before = openHistory(file)
  await before.save('tcgplayer', new Map([['2026/12/01', all(1)]]))
  before.close()
  // Says so after the first part is saved, and then goes on.
  const code = `const { openHistory } = await import(${JSON.stringify(new URL('../src/history.ts', import.meta.url).href)}), history = openHistory(${JSON.stringify(file)})
    void history.save('tcgplayer', new Map([['2026/12/02', Array.from({ length: ${products} }, (_, product) => ({ product, kind: 'normal', price: 2 }))]]))
    setImmediate(() => setImmediate(() => process.kill(process.pid, 'SIGKILL')))`
  await new Promise((resolve) => spawn(process.execPath, ['--input-type=module', '-e', code], { stdio: 'inherit' }).on('exit', resolve))
  const after = openHistory(file)
  try {
    const read = (product: number) => after.read('tcgplayer', product, '2026/12/01', '2026/12/02').normal!.map(({ price }) => price)
    assert.deepEqual([read(0), read(products - 1)], [[1, 2], [1]], 'it was killed in the middle')
    assert.equal(after.has('tcgplayer', '2026/12/02'), false)
    await after.save('tcgplayer', new Map([['2026/12/02', all(2)]]))
    assert.deepEqual([read(0), read(products - 1)], [[1, 2], [1, 2]])
  } finally {
    after.close()
  }
})

test('a history damaged in the middle costs only its own prices', async (t) => {
  const file = join(await folder(t), 'history.db'), history = openHistory(file)
  await history.save('tcgplayer', new Map([['2026/12/01', Array.from({ length: 20_000 }, (_, product) => ({ product: product * 100, kind: 'holofoil', price: 5 }))]]))
  history.close()
  const damaged = await readFile(file)
  // Everything after the first pages, which say what is in the file.
  damaged.fill(0xff, 4 * 4096)
  const server = await start(t, { PRICES: 'off', HISTORY: 'on' }, saved, damaged)
  const past = await server.get(`/v2/cards/${CARD}/prices`, { unchecked: true })
  assert.equal(past.status, 500)
  assert.equal((await past.json() as any).error.code, 500)
  await server.until(/malformed/)
  assert.deepEqual((await server.card()).tcgplayer.prices.holofoil, old)
})
