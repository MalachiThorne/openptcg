/** What goes wrong around a server: disks, damaged files, sudden and polite stops, visitors who leave, and crowds. What the shops do wrong is in downloads.test.ts, slow readers are in server.test.ts. */
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { chmod, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { connect, createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import { openHistory } from '../src/history.ts'
import { CARD, old, saved, start, today } from './server.ts'

const folder = async (t: TestContext) => {
  const dir = await mkdtemp(join(tmpdir(), 'openptcg-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  return dir
}

test('a full disk does not stop new prices, and the file from before stays whole', async (t) => {
  const server = await start(t, { FAKE_SHOPS: 'good', DISK: 'full', METRICS_PORT: '0' }, saved)
  await server.until(/Price refresh failed.*ENOSPC/)
  assert.equal((await server.card()).tcgplayer.updatedAt, today)
  assert.equal(await readFile(join(server.dir, 'prices.json'), 'utf8'), saved)
})

test('a read-only disk does not stop the server', async (t) => {
  const server = await start(t, { FAKE_SHOPS: 'good', DISK: 'read-only', METRICS_PORT: '0' }, saved)
  await server.until(/Price refresh failed.*EROFS/)
  assert.equal((await server.card()).tcgplayer.updatedAt, today)
  assert.equal(await readFile(join(server.dir, 'prices.json'), 'utf8'), saved)
})

const cannotProtect = process.platform === 'win32' ? 'Windows has no read-only folders' : process.getuid?.() === 0 && 'the administrator may write everywhere'
test('a folder that really is read-only does not stop the server either, also with a history', { skip: cannotProtect }, async (t) => {
  const dir = await folder(t)
  await chmod(dir, 0o555)
  const server = await start(t, { FAKE_SHOPS: 'good', HISTORY: 'on', METRICS_PORT: '0' }, undefined, undefined, dir)
  await server.until(/Price history is off/)
  await server.until(/Price refresh failed/)
  assert.equal((await server.card()).tcgplayer.updatedAt, today)
  await chmod(dir, 0o755)
})

test('a server killed while it saves prices starts again with the ones before', async (t) => {
  const first = await start(t, { FAKE_SHOPS: 'good', FAKE_CLOSED: 'on', DISK: 'killed' }, saved)
  await writeFile(join(first.dir, 'open'), '')
  await first.exited
  assert.equal(await readFile(join(first.dir, 'prices.json'), 'utf8'), saved)
  assert.ok((await readdir(first.dir)).some((name) => name.endsWith('.tmp')), 'it was killed in the middle')
  const second = await start(t, { PRICES: 'off' }, undefined, undefined, first.dir)
  assert.deepEqual((await second.card()).tcgplayer.prices.holofoil, old)
})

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

/** An answer read with a plain connection. `began` hears when its first part is here. */
function read(port: number, path: string, began = () => {}): Promise<{ got: number; whole: number }> {
  return new Promise((resolve) => {
    let size = 0, head = '', whole = Infinity
    const socket = connect(port, '127.0.0.1', () => socket.write(`GET ${path} HTTP/1.1\r\nHost: a\r\nConnection: close\r\n\r\n`))
    socket.once('data', began).on('data', (chunk) => {
      size += chunk.length
      if (whole === Infinity) {
        head += chunk.toString('latin1')
        const end = head.indexOf('\r\n\r\n')
        if (end >= 0) whole = end + 4 + Number(/content-length: (\d+)/i.exec(head)?.[1])
      }
    }).on('error', () => {}).on('close', () => resolve({ got: size, whole }))
  })
}

/** After five seconds the server stops in any case. */
const CUT_OFF = 4900

test('a polite stop finishes every answer that was begun, and then ends', async (t) => {
  const server = await start(t, { PRICES: 'off', RATE_LIMIT: '0' })
  // Connections that are open and ask nothing must not hold it up.
  const idle = connect(server.port, '127.0.0.1').on('error', () => {})
  // The server makes one answer after the other, so when the first is here, most of the others are still to be made.
  let begun: ReturnType<typeof read>[] = []
  await new Promise<void>((first) => { begun = Array.from({ length: 30 }, (_, i) => read(server.port, `/v2/cards?page=${i + 1}&orderBy=name`, first)) })
  server.stop()
  const started = performance.now(), answers = await Promise.all(begun)
  for (const [i, { got, whole }] of answers.entries()) assert.equal(got, whole, `answer ${i}`)
  assert.equal(await server.exited, 0)
  assert.ok(performance.now() - started < CUT_OFF, 'it did not have to be cut off')
  idle.destroy()
})

const freePort = () => new Promise<number>((resolve) => { const server = createServer().listen(0, () => { const { port } = server.address() as { port: number }; server.close(() => resolve(port)) }) })

test('a restart while people ask gives nobody a wrong or half answer', { timeout: 60_000 }, async (t) => {
  const PORT = String(await freePort())
  const first = await start(t, { PRICES: 'off', PORT }, saved)
  let asking = true
  const seen = { before: 0, after: 0, away: 0 }, wrong: string[] = []
  let second: Awaited<ReturnType<typeof start>> | undefined
  const people = Array.from({ length: 20 }, async (_, person) => {
    for (let i = 0; asking; i++) {
      try {
        const answer = await first.get(i % 2 ? `/v2/cards?pageSize=50&page=${person + i}` : `/v2/cards/${CARD}`)
        if (answer.status !== 200) wrong.push(String(answer.status))
        seen[second ? 'after' : 'before']++
      } catch (error) {
        // Nobody was there to take the request, or the connection was closed before an answer began. An app simply asks again.
        const code = (error as { cause?: { code?: string } }).cause?.code ?? String(error)
        // "terminated" is what an answer that was cut off in the middle looks like.
        if (!String(error).includes('terminated') && ['ECONNREFUSED', 'ECONNRESET', 'UND_ERR_SOCKET'].includes(code)) { seen.away++; await sleep(50) } else wrong.push(String(error))
      }
    }
  })
  const enough = async (when: 'before' | 'after') => { while (seen[when] < 50 && !wrong.length) await sleep(20) }
  await enough('before')
  const started = performance.now()
  first.stop()
  assert.equal(await first.exited, 0)
  const took = performance.now() - started
  second = await start(t, { PRICES: 'off', PORT }, undefined, undefined, first.dir)
  await enough('after')
  asking = false
  await Promise.all(people)
  assert.deepEqual(wrong, [])
  assert.ok(took < CUT_OFF, `people who keep asking held the stop up for ${Math.round(took)} ms`)
})

test('visitors who hang up leave nothing behind', async (t) => {
  const server = await start(t, { PRICES: 'off', RATE_LIMIT: '1000', MAX_VISITOR_MS: '0' })
  await server.get('/v2/types')
  const before = await server.usage()
  for (let round = 0; round < 3; round++) {
    await Promise.all(Array.from({ length: 60 }, (_, i) => new Promise((resolve) => {
      const socket = connect(server.port, '127.0.0.1', () => {
        socket.write(`GET /v1/cards?pageSize=1000&page=${i % 20} HTTP/1.1\r\nHost: a\r\n\r\n`)
        // Some leave before the answer, some in the middle of it.
        if (i % 2) setTimeout(() => socket.destroy(), i); else socket.once('data', () => socket.destroy())
      })
      socket.on('error', () => {}).on('close', resolve)
    })))
  }
  assert.equal((await server.get('/v2/types')).status, 200, 'their unread answers no longer count for the limit')
  let after = await server.usage()
  for (let i = 0; i < 40 && after.open > before.open + 1; i++) { await sleep(100); after = await server.usage() }
  assert.ok(after.open <= before.open + 1, `${before.open} things were open, and now ${after.open}`)
})

test('a burst over the limit is refused exactly, and others notice nothing', async (t) => {
  const server = await start(t, { PRICES: 'off', RATE_LIMIT: '50', MAX_VISITOR_MS: '0', CLIENT_IP_HEADER: 'X-Forwarded-For' })
  const from = async (ip: string, path: string) => (await server.get(path, { headers: { 'X-Forwarded-For': ip } })).status
  const [burst, others] = await Promise.all([
    Promise.all(Array.from({ length: 300 }, (_, i) => from('203.0.113.1', `/v2/cards/base1-${i % 102 + 1}`))),
    Promise.all(Array.from({ length: 40 }, (_, i) => from(`198.51.100.${i}`, '/v2/types'))),
  ])
  assert.deepEqual([burst.filter((status) => status === 200).length, burst.filter((status) => status === 429).length], [50, 250])
  assert.deepEqual(new Set(others), new Set([200]))
})
