/** The comparison of two servers: it must find every kind of difference, and nothing between two equal ones. Made-up servers stand in for the real ones. */
import assert from 'node:assert/strict'
import { createServer, type RequestListener } from 'node:http'
import type { AddressInfo } from 'node:net'
import { test, type TestContext } from 'node:test'
import { gzipSync } from 'node:zlib'
import { checkSettings, compare, readAccepted, zoneWithAnotherDay } from '../scripts/compare.ts'
import type { Question } from '../scripts/compare-questions.ts'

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
  assert.deepEqual(await parts(t, packed(0), packed(9)), [])
  assert.ok((await parts(t, packed(9, text.replace('same', 'sane')), packed(9))).includes('content'))
})

test('a packed answer may have another length, but has to say the right one', async (t) => {
  const packed = gzipSync('the same text, '.repeat(100), { level: 9 }), other = gzipSync('the same text, '.repeat(100), { level: 0 })
  /** `says` is what the header says after GET, and `afterHead` after HEAD. */
  const like = (body: Buffer, says = body.length, afterHead = says): RequestListener => (incoming) => {
    const head = incoming.method === 'HEAD'
    // Written by hand, because Node would correct a wrong length.
    incoming.socket.end(`HTTP/1.1 200 OK\r\nconnection: close\r\ncontent-encoding: gzip\r\ncontent-length: ${head ? afterHead : says}\r\n\r\n${head ? '' : body.toString('latin1')}`, 'latin1')
  }
  const differ = async (second: RequestListener, asked: Question = question) => (await compare([await serve(t, like(packed)), await serve(t, second)], [asked], [])).differences.length > 0
  const head: Question = { ...question, method: 'HEAD' }
  for (const asked of [question, head, raw] as Question[]) assert.equal(await differ(like(other), asked), false, asked.name)
  assert.equal(await differ(like(other, other.length, 5), head), true)
  for (const wrong of [-3, 3]) for (const wronged of [question, raw] as Question[]) {
    const shown: boolean = await differ(like(other, other.length + wrong), wronged)
    assert.ok(shown, `${wrong} ${wronged.name}`)
  }
})

test('the time zone it asks for has another day than UTC at every hour', () => {
  for (let hour = 0; hour < 24; hour++) for (const minute of [0, 59]) {
    // Also for as long as the comparison takes.
    const now = new Date(Date.UTC(2026, 11, 31, hour, minute)), timeZone = zoneWithAnotherDay(now)
    if (hour === 23 && minute === 59) continue
    assert.notEqual(now.toLocaleDateString('sv', { timeZone }), now.toISOString().slice(0, 10))
  }
})

test('two servers that do not answer are not equal', async (t) => {
  const silent: RequestListener = (incoming) => { incoming.socket.destroy() }, nobody = new URL('http://127.0.0.1:1')
  for (const asked of [question, raw]) {
    for (const servers of [[await serve(t, silent), await serve(t, silent)], [nobody, nobody]] as const) {
      const { differences } = await compare(servers, [asked], [])
      assert.match(differences[0]!.one, /no answer/)
    }
  }
})

test('a closed connection is only forgiven when it had been quiet for long', async (t) => {
  /** Closes each connection as soon as it is used for a second time. */
  const seen = new WeakSet<object>(), forgetful: RequestListener = (incoming, outgoing) => { if (seen.has(incoming.socket)) incoming.socket.resetAndDestroy(); else { seen.add(incoming.socket); replying({})(incoming, outgoing) } }
  const servers = [await serve(t, forgetful), await serve(t, replying({}))] as const, questions = Array.from({ length: 60 }, () => question)
  const strict = await compare(servers, questions, [])
  assert.ok(strict.dropped[0] > 0)
  assert.equal(strict.differences.length, strict.dropped[0])
  assert.deepEqual([strict.dropped[1], strict.quiet], [0, [0, 0]])
  // Here every connection counts as quiet for long at once.
  const patient = await compare(servers, questions, [], 0)
  assert.deepEqual([patient.differences, patient.dropped], [[], [0, 0]])
  assert.ok(patient.quiet[0] > 0)
})

test('a visitor who already has the answer sends the ETag of the same server', async (t) => {
  const knowing = (recognises: boolean): RequestListener => (incoming, outgoing) => { const known = recognises && incoming.headers['if-none-match'] === 'W/"a"'; outgoing.writeHead(known ? 304 : 200, { etag: 'W/"a"' }).end() }
  const asked: Question = { ...question, headers: { 'if-none-match': '{etag}' } }
  const { differences, statuses } = await compare([await serve(t, knowing(true)), await serve(t, knowing(false))], [asked], [])
  assert.equal(differences.find(({ part }) => part === 'status')?.one, 'HTTP/1.1 304 Not Modified')
  assert.deepEqual([...statuses], [['304', 1]])
})

test('each answer on one connection is compared', async (t) => {
  const one = (path: string, method = 'GET', last = '') => `${method} ${path} HTTP/1.1\r\nHost: x\r\n${last}\r\n`
  const asked: Question = { ...raw, bytes: Buffer.from(one('/1') + one('/2', 'HEAD') + one('/3', 'GET', 'Connection: close\r\n')) }
  const naming = (third: string, date: string): RequestListener => (incoming, outgoing) => replying({ body: incoming.url === '/3' ? third : 'same', headers: { date } })(incoming, outgoing)
  const differ = async (third: string) => (await compare([await serve(t, naming('abc', 'now')), await serve(t, naming(third, 'then'))], [asked], [])).differences.map(({ part }) => part)
  assert.deepEqual(await differ('abc'), [])
  assert.deepEqual(await differ('abcd'), ['answer 3: content-length', 'content'])
})

test('an answer without content in pieces has no content', async (t) => {
  const pieces = await serve(t, (_, outgoing) => { outgoing.writeHead(417, { date: 'now' }); outgoing.write(''); outgoing.end() }), length = await serve(t, replying({ status: 417, body: '', headers: { date: 'now' } }))
  const parts = (await compare([pieces, length], [raw], [])).differences.map(({ part }) => part)
  assert.ok(parts.includes('transfer-encoding') && !parts.includes('content'), parts.join())
})

test('an accepted difference names both values, hides nothing else, and has to be needed', async (t) => {
  const servers = [await serve(t, replying({})), await serve(t, replying({ status: 400, headers: { 'x-a': '1' } }))] as const
  const allow = async (file: string) => { const { differences, unused } = await compare(servers, [question], readAccepted(file)); return [differences.map(({ part }) => part), unused.length] }
  assert.deepEqual(await allow('# a note\n\nstatus | GET /v2/cards/* | HTTP/1.1 200 OK | * 400 * BECAUSE the new server is stricter here\ncontent | GET /v1/* | a | b BECAUSE this one is never needed\n'), [['x-a'], 1])
  assert.deepEqual(await allow('status | GET /v2/cards/* | HTTP/1.1 200 OK | * 404 * BECAUSE another value is another mistake'), [['status', 'x-a'], 1])
  assert.deepEqual(await allow('x-a | * | (not there) | 1 BECAUSE the new server has one more header'), [['status'], 0])
  const star = [await serve(t, replying({})), await serve(t, replying({ headers: { 'x-a': '*' } }))] as const, left = async (value: string) => (await compare(star, [question], readAccepted(`x-a | * | (not there) | ${value} BECAUSE web pages may read it`))).differences.length
  assert.deepEqual([await left('\\*'), await left('\\*\\*')], [0, 1], 'a star itself')
  for (const line of ['status | GET /v2/cards | 1 | 2', 'status | GET /v2/cards | 1 | 2 BECAUSE so', 'status | GET /v2/cards BECAUSE there are no values in it', 'status | GET /v2/cards | * | * BECAUSE every value is fine for us', 'status | * | HTTP/1.1 200 OK | * BECAUSE every second value is fine', 'status | * | ** | HTTP/1.1 200 OK BECAUSE every first value is fine', 'content | * | {"data"* | {} BECAUSE a part of the text is not all of it']) assert.throws(() => readAccepted(line), /compare-accepted\.txt/)
})

test('servers that cannot be compared well are refused before the first question', async (t) => {
  const good = { history: true, prices: { tcgplayer: { updatedAt: '2026/12/01' }, cardmarket: { updatedAt: '2026/12/01' } }, japanese: {} }
  const like = (health: object, headers = {}) => serve(t, (incoming, outgoing) => replying({ headers, body: JSON.stringify(incoming.url === '/health' ? { ...good, ...health } : {}) })(incoming, outgoing))
  const fine = await like({})
  await checkSettings([fine, await like({})])
  await assert.rejects(checkSettings([fine, await like({ history: false })]), /HISTORY=on/)
  await checkSettings([await like({ history: false, prices: {} }), await like({ history: false, prices: {} })], true)
  await assert.rejects(checkSettings([await like({ prices: { ...good.prices, cardmarket: { updatedAt: null } } }), fine]), /no prices from cardmarket/)
  await assert.rejects(checkSettings([fine, await like({ japanese: null })]), /Japanese/)
  await assert.rejects(checkSettings([fine, await like({}, { 'access-control-expose-headers': 'RateLimit-Limit' })]), /RATE_LIMIT=0/)
  await assert.rejects(checkSettings([fine, new URL(`http://localhost:${fine.port}`)]), /the same server/)
})
