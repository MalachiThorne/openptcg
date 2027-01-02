/** The comparison of two servers: it must find every kind of difference, and nothing between two equal ones. Made-up servers stand in for the real ones. */
import assert from 'node:assert/strict'
import { createServer, type RequestListener } from 'node:http'
import type { AddressInfo } from 'node:net'
import { test, type TestContext } from 'node:test'
import { gzipSync } from 'node:zlib'
import { compare, readAccepted, type Question } from '../scripts/compare.ts'

const question: Question = { kind: 'usual', method: 'GET', path: '/v2/cards/a-1', headers: {}, name: 'GET /v2/cards/a-1' }
const raw: Question = { kind: 'raw', bytes: Buffer.from('GET / HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n'), name: 'raw request "one"' }

async function serve(t: TestContext, listener: RequestListener): Promise<URL> {
  const server = createServer(listener).listen(0, '127.0.0.1')
  await new Promise((resolve) => server.once('listening', resolve))
  t.after(() => { server.closeAllConnections(); server.close() })
  return new URL(`http://127.0.0.1:${(server.address() as AddressInfo).port}`)
}
type Reply = { status?: number; headers?: Record<string, string | string[]>; body?: string | Buffer }
const replying = ({ status = 200, headers = {}, body = '{"data":1}' }: Reply): RequestListener => (_, outgoing) => { outgoing.writeHead(status, { 'content-length': Buffer.byteLength(body), ...headers }).end(body) }
/** Which parts differ between the usual answer, or `first`, and `second`. */
async function parts(t: TestContext, second: Reply, first: Reply = {}, asked = question): Promise<string[]> {
  const { differences } = await compare([await serve(t, replying(first)), await serve(t, replying(second))], [asked], [])
  for (const { question: shown } of differences) assert.equal(shown, asked.name)
  return differences.map(({ part }) => part)
}

test('equal answers have no difference, whatever belongs only to the moment or the connection', async (t) => {
  for (const asked of [question, raw]) {
    assert.deepEqual(await parts(t, {}, {}, asked), [])
    assert.deepEqual(await parts(t, { headers: { Date: 'yesterday', 'RateLimit-Remaining': '5', 'Keep-Alive': 'timeout=9', 'X-A': '1' } }, { headers: { 'x-a': '1' } }, asked), [])
  }
})

test('every kind of difference is found', async (t) => {
  for (const asked of [question, raw]) {
    assert.deepEqual(await parts(t, { status: 404 }, {}, asked), ['status'])
    assert.deepEqual(await parts(t, { body: '{"data":2}' }, {}, asked), ['content'])
    assert.deepEqual(await parts(t, { headers: { 'x-a': '1' } }, {}, asked), ['x-a'])
    assert.deepEqual(await parts(t, {}, { headers: { 'x-a': '1' } }, asked), ['x-a'])
    assert.deepEqual(await parts(t, { headers: { 'x-a': ['1', '1'] } }, { headers: { 'x-a': '1' } }, asked), ['x-a'])
  }
})

test('packed answers are compared by what is in them', async (t) => {
  const text = 'the same text, '.repeat(100), packed = (level: number, content = text): Reply => ({ headers: { 'content-encoding': 'gzip' }, body: gzipSync(content, { level }) })
  assert.deepEqual(await parts(t, packed(1), packed(1)), [])
  assert.deepEqual(await parts(t, packed(0), packed(9)), ['content-length'])
  assert.ok((await parts(t, packed(9, text.replace('same', 'sane')), packed(9))).includes('content'))
})

test('two servers that do not answer are not equal', async (t) => {
  const silent: RequestListener = (incoming) => { incoming.socket.destroy() }
  const { differences } = await compare([await serve(t, silent), await serve(t, silent)], [question], [])
  assert.match(differences[0]!.one, /no answer/)
})

test('a server that closes a quiet connection is asked once more', async (t) => {
  /** Closes each connection as soon as it is used for a second time. */
  const seen = new WeakSet<object>(), forgetful: RequestListener = (incoming, outgoing) => { if (seen.has(incoming.socket)) incoming.socket.resetAndDestroy(); else { seen.add(incoming.socket); replying({})(incoming, outgoing) } }
  const { differences } = await compare([await serve(t, forgetful), await serve(t, replying({}))], Array.from({ length: 60 }, () => question), [])
  assert.deepEqual(differences, [])
})

test('an accepted difference needs a reason, hides nothing else, and has to be needed', async (t) => {
  const servers = [await serve(t, replying({})), await serve(t, replying({ status: 400, headers: { 'x-a': '1' } }))] as const
  const accepted = readAccepted('# a note\n\nstatus | GET /v2/cards/* BECAUSE the new server is stricter here\ncontent | GET /v1/* BECAUSE this one is never needed\n')
  const { differences, unused } = await compare(servers, [question], accepted)
  assert.deepEqual(differences.map(({ part }) => part), ['x-a'])
  assert.deepEqual(unused, ['content | GET /v1/* BECAUSE this one is never needed'])
  for (const line of ['status | GET /v2/cards', 'status | GET /v2/cards BECAUSE so', 'GET /v2/cards BECAUSE there is no part in this line']) assert.throws(() => readAccepted(line), /compare-accepted\.txt/)
})
