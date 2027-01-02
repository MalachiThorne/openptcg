/** What goes wrong around a server: disks, damaged files, sudden and polite stops, visitors who leave, and crowds. What the shops do wrong is in downloads.test.ts, slow readers are in server.test.ts. */
import assert from 'node:assert/strict'
import { chmod, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { connect, createServer, type Socket } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import { cannotStop, CARD, insideNode, old, saved, start, today } from './server.ts'

const folder = async (t: TestContext) => {
  const dir = await mkdtemp(join(tmpdir(), 'openptcg-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  return dir
}

test('a full disk does not stop new prices, and the file from before stays whole', { skip: insideNode }, async (t) => {
  const server = await start(t, { FAKE_SHOPS: 'good', DISK: 'full', METRICS_PORT: '0' }, saved)
  await server.until(/Price refresh failed.*ENOSPC/)
  assert.equal((await server.card()).tcgplayer.updatedAt, today)
  assert.equal(await readFile(join(server.dir, 'prices.json'), 'utf8'), saved)
})

test('a read-only disk does not stop the server', { skip: insideNode }, async (t) => {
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

test('a server killed while it saves prices starts again with the ones before', { skip: insideNode }, async (t) => {
  const first = await start(t, { FAKE_SHOPS: 'good', FAKE_CLOSED: 'on', DISK: 'killed' }, saved)
  await writeFile(join(first.dir, 'open'), '')
  await first.exited
  assert.equal(await readFile(join(first.dir, 'prices.json'), 'utf8'), saved)
  assert.ok((await readdir(first.dir)).some((name) => name.endsWith('.tmp')), 'it was killed in the middle')
  const second = await start(t, { PRICES: 'off' }, undefined, undefined, first.dir)
  assert.deepEqual((await second.card()).tcgplayer.prices.holofoil, old)
})

/** An answer read with a plain connection. `began` hears when its first part is here. With `stay` the visitor leaves it to the server to close the connection. */
function read(port: number, path: string, began = () => {}, stay = false): Promise<{ got: number; whole: number }> {
  return new Promise((resolve) => {
    let size = 0, head = '', whole = Infinity
    const socket = connect(port, '127.0.0.1', () => socket.write(`GET ${path} HTTP/1.1\r\nHost: a\r\nAccept-Encoding: gzip\r\n${stay ? '' : 'Connection: close\r\n'}\r\n`))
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

test('a polite stop finishes every answer that was begun, and then ends', { skip: cannotStop }, async (t) => {
  const server = await start(t, { PRICES: 'off', RATE_LIMIT: '0', METRICS_PORT: '0' })
  // Connections that are open and ask nothing must not hold it up.
  const idle = connect(server.port, '127.0.0.1').on('error', () => {})
  // Nor may people who ask again as soon as they have an answer.
  let asked = 0
  const keen = Array.from({ length: 5 }, () => {
    const socket = connect(server.port, '127.0.0.1')
    const ask = () => { socket.write(`GET /v2/cards?page=1&nothing=${asked++} HTTP/1.1\r\nHost: a\r\nAccept-Encoding: gzip\r\n\r\n`) }
    return socket.on('connect', ask).on('data', (chunk) => { if (chunk.includes('HTTP/1.1 200')) ask() }).on('error', () => {})
  })
  // Compressing takes a while, so when the first answer is here, most of the others are still to be finished.
  let begun: ReturnType<typeof read>[] = []
  await new Promise<void>((first) => { begun = Array.from({ length: 30 }, (_, i) => read(server.port, `/v1/cards?pageSize=1000&page=${i % 20 + 1}&supertype=${i < 20 ? '' : 'energy'}`, first, i % 3 === 0)) })
  server.stop()
  const started = performance.now(), answers = await Promise.all(begun)
  for (const [i, { got, whole }] of answers.entries()) assert.equal(got, whole, `answer ${i}`)
  assert.equal(await server.exited, 0)
  assert.ok(performance.now() - started < CUT_OFF, 'it did not have to be cut off')
  idle.destroy()
  for (const socket of keen) socket.destroy()
  const [day] = await readdir(join(server.dir, 'usage'))
  assert.ok(JSON.parse(await readFile(join(server.dir, 'usage', day!), 'utf8')).requests.v1[200] >= 30, "the day's numbers are saved")
})

test('a stop still answers somebody who has just connected, and tells them to come back on a new connection', { skip: cannotStop }, async (t) => {
  const server = await start(t, { PRICES: 'off' })
  const socket = connect(server.port, '127.0.0.1').on('error', () => {})
  await new Promise((resolve) => socket.once('connect', resolve))
  const closed = new Promise((resolve) => socket.once('close', resolve))
  await server.get('/health')
  server.stop()
  // On its way while the server is already stopping.
  await sleep(200)
  let answer = ''
  socket.on('data', (chunk) => { answer += chunk }).write('GET /v2/types HTTP/1.1\r\nHost: a\r\n\r\n')
  await closed
  assert.match(answer, /^HTTP\/1\.1 200 [^]*\r\nConnection: close\r\n/i)
  assert.match(answer, /"Fire"/)
})

/** How many answers are in what a visitor received, and how many bytes the last one lacks. */
function answersIn(received: Buffer): { answers: number; lacking: number } {
  let answers = 0, at = 0
  for (; at < received.length; answers++) {
    const end = received.indexOf('\r\n\r\n', at)
    at = end + 4 + Number(/content-length: (\d+)/i.exec(received.toString('latin1', at, end))![1])
  }
  return { answers, lacking: at - received.length }
}

test('a polite stop waits for visitors on a slow line, who have only a part of their answer', { skip: cannotStop }, async (t) => {
  const server = await start(t, { PRICES: 'off', RATE_LIMIT: '0' })
  // The system takes a few megabytes off the server's hands. Only what is beyond that can be lost.
  const ask = Array.from({ length: 15 }, (_, i) => `GET /v1/cards?pageSize=1000&page=${i + 1} HTTP/1.1\r\nHost: a\r\n\r\n`).join('')
  const visitors = await Promise.all(Array.from({ length: 4 }, () => new Promise<Socket>((resolve) => {
    const socket = connect(server.port, '127.0.0.1', () => socket.write(ask)).on('error', () => {})
    socket.once('readable', () => resolve(socket))
  })))
  // Until every line is full.
  await sleep(1000)
  server.stop()
  await sleep(1000)
  const received = await Promise.all(visitors.map((socket) => new Promise<Buffer>((resolve) => {
    const parts: Buffer[] = []
    socket.on('data', (chunk: Buffer) => parts.push(chunk)).on('close', () => resolve(Buffer.concat(parts)))
  })))
  for (const answer of received.map(answersIn)) {
    assert.ok(answer.answers < 15, 'the line was never full, so this shows nothing')
    assert.equal(answer.lacking, 0, `answer ${answer.answers} was cut off`)
  }
  assert.equal(await server.exited, 0)
})

const freePort = () => new Promise<number>((resolve) => { const server = createServer().listen(0, () => { const { port } = server.address() as { port: number }; server.close(() => resolve(port)) }) })

test('a restart while people ask gives nobody a wrong or half answer', { timeout: 60_000, skip: cannotStop }, async (t) => {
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
  if (!insideNode || process.platform === 'linux') assert.ok(after.open <= before.open + 1, `${before.open} things were open, and now ${after.open}`)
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
