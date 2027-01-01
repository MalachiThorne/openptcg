/** Runs the web server with the settings of deploy/oracle/server.yaml, and the script that lets Cloudflare in front, with stand-ins for everything outside this computer. */
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { request } from 'node:https'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { serverFile, startFront } from '../scripts/front.ts'

const caddy = process.env.CADDY || 'caddy'
const withoutCaddy = spawnSync(caddy, ['version']).status !== 0 && !process.env.CADDY && 'Needs Caddy, or its place in CADDY'
const withoutBash = process.platform === 'win32' && !process.env.MSYSTEM && 'Needs Git Bash on Windows'

async function folderFor(t: TestContext) {
  const folder = await mkdtemp(join(tmpdir(), 'openptcg-'))
  t.after(() => rm(folder, { recursive: true, force: true }))
  return folder
}

/** What the API is told about a visitor who sends these headers from this computer. */
async function seenThrough(t: TestContext, cloudflare: string[]) {
  const folder = await folderFor(t)
  const api = createServer((incoming, outgoing) => outgoing.end(JSON.stringify(incoming.headers))).listen(0, '127.0.0.1')
  await new Promise((resolve) => api.once('listening', resolve))
  const front = await startFront({ api: `http://127.0.0.1:${(api.address() as AddressInfo).port}`, folder, cloudflare })
  t.after(async () => { await front.stop(); api.close() })
  const ask = (headers: Record<string, string>) => new Promise<Record<string, string>>((resolve, reject) => {
    request(front.address, { headers, rejectUnauthorized: false, agent: false }, (answer) => {
      let text = ''
      answer.on('data', (chunk) => { text += chunk }).on('end', () => { try { resolve(JSON.parse(text)) } catch (error) { reject(error) } })
    }).on('error', reject).end()
  })
  let log = ''
  front.process.stderr!.on('data', (chunk) => { log += chunk })
  return { ask, key: front.key, log: () => log, stopApi: () => new Promise((resolve) => { api.close(resolve); api.closeAllConnections() }) }
}
const HERE = /^(127\.0\.0\.1|::1)$/, VISITOR = '203.0.113.9'

test("Cloudflare's word about a visitor counts only with the key and from Cloudflare's addresses", { skip: withoutCaddy }, async (t) => {
  const { ask, key } = await seenThrough(t, ['127.0.0.0/8', '::1/128'])
  const seen = await ask({ 'CF-Connecting-IP': VISITOR, 'X-Cloudflare-Key': key, 'X-Forwarded-For': '198.51.100.1' })
  assert.equal(seen['x-forwarded-for'], VISITOR)
  assert.equal(seen['x-cloudflare-key'], undefined, 'the key goes no further')
  const wrong: Record<string, string>[] = [{}, { 'X-Cloudflare-Key': '' }, { 'X-Cloudflare-Key': key + 'k' }]
  for (const more of wrong) assert.match((await ask({ 'CF-Connecting-IP': VISITOR, 'X-Forwarded-For': VISITOR, ...more }))['x-forwarded-for']!, HERE, JSON.stringify(more))
  assert.match((await ask({ 'X-Cloudflare-Key': key, 'X-Forwarded-For': VISITOR }))['x-forwarded-for']!, HERE, 'without an address from Cloudflare')
})

test('the key does not help anybody who is not at Cloudflare', { skip: withoutCaddy }, async (t) => {
  const { ask, key } = await seenThrough(t, ['192.0.2.0/24'])
  assert.match((await ask({ 'CF-Connecting-IP': VISITOR, 'X-Cloudflare-Key': key }))['x-forwarded-for']!, HERE)
})

test('without Cloudflare in front, nobody can choose their address', { skip: withoutCaddy }, async (t) => {
  const { ask, key } = await seenThrough(t, [])
  for (const sent of [key, '']) assert.match((await ask({ 'CF-Connecting-IP': VISITOR, 'X-Cloudflare-Key': sent, 'X-Forwarded-For': VISITOR }))['x-forwarded-for']!, HERE)
})

test('secrets stay out of the log, also when the API is away', { skip: withoutCaddy }, async (t) => {
  const { ask, key, log, stopApi } = await seenThrough(t, [])
  await stopApi()
  const secret = 's'.repeat(32)
  // The web server's own error page is empty and not JSON.
  await ask({ 'X-Cloudflare-Key': key, 'X-Skip-Limit-Key': secret, 'X-Ordinary': 'seen' }).catch(() => undefined)
  for (let i = 0; i < 50 && !log().includes('X-Ordinary'); i++) await new Promise((resolve) => setTimeout(resolve, 100))
  assert.match(log(), /X-Ordinary/, 'the request is in the log')
  assert.ok(!log().includes(key) && !log().includes(secret))
})

const V4 = ['173.245.48.0/20', '103.21.244.0/22', '104.16.0.0/13'], V6 = ['2400:cb00::/32', '2a06:98c0::/29']
const KEY = 'a1'.repeat(16)
/** curl gives the lists in V4 and V6, and docker writes down what it was asked. A list that is "down" cannot be downloaded. */
const STAND_INS = {
  curl: 'for a; do :; done; case "$a" in *v4) l="$V4";; *) l="$V6";; esac; [ "$l" != down ] || exit 22; printf %s "$l"',
  docker: 'echo "$*" >> "$STATE/calls"; [ -z "$REFUSED" ]',
}
async function serverWith(t: TestContext, key?: string) {
  const folder = await folderFor(t), stand = join(folder, 'bin')
  await mkdir(stand)
  for (const [name, script] of Object.entries(STAND_INS)) { await writeFile(join(stand, name), `#!/bin/sh\n${script}\n`); await chmod(join(stand, name), 0o755) }
  await writeFile(join(folder, 'cloudflare.sh'), await serverFile('cloudflare.sh'))
  await writeFile(join(folder, 'calls'), '')
  if (key !== undefined) await writeFile(join(folder, 'cloudflare.key'), key + '\n')
  return {
    folder,
    run: (settings: Record<string, string> = {}) => spawnSync('bash', ['cloudflare.sh'], { cwd: folder, encoding: 'utf8', env: { ...process.env, PATH: stand + delimiter + process.env.PATH, STATE: folder.replaceAll('\\', '/'), V4: V4.join('\n'), V6: V6.join('\n'), REFUSED: '', ...settings } }),
    written: () => readFile(join(folder, 'cloudflare/visitors'), 'utf8').catch(() => undefined),
    reloads: async () => (await readFile(join(folder, 'calls'), 'utf8')).split('\n').filter((line) => line.includes('caddy reload')).length,
  }
}
const expected = `import visitors_from_cloudflare ${KEY} ${[...V4, ...V6].join(' ')}\n`

test("Cloudflare's addresses are written down once, and again when they change", { skip: withoutBash }, async (t) => {
  const server = await serverWith(t, KEY)
  const first = server.run()
  assert.equal(first.status, 0, first.stdout + first.stderr)
  assert.doesNotMatch(first.stdout + first.stderr, new RegExp(KEY), 'the key stays out of the log')
  assert.equal(await server.written(), expected)
  assert.equal(server.run().status, 0)
  assert.equal(await server.reloads(), 1)
  assert.equal(server.run({ V6: '2400:cb00::/32' }).status, 0)
  assert.equal(await server.written(), expected.replace(' 2a06:98c0::/29', ''))
  assert.equal(await server.reloads(), 2)
})

test('a list that cannot be right changes nothing', { skip: withoutBash }, async (t) => {
  const server = await serverWith(t, KEY)
  assert.equal(server.run().status, 0)
  for (const V4 of ['down', '', '<html>Busy</html>', '0.0.0.0/0', '104.16.0.0/13 {\n}', '104.16.0.0']) {
    assert.notEqual(server.run({ V4 }).status, 0, V4)
    assert.equal(await server.written(), expected, V4)
  }
  for (const V6 of ['down', '', '::/0']) assert.notEqual(server.run({ V6 }).status, 0, V6)
  const refused = server.run({ V6: '2400:cb00::/32', REFUSED: 'yes' })
  assert.notEqual(refused.status, 0)
  assert.equal(await server.written(), expected, 'what the web server refuses is taken back')
  assert.equal(server.run({ V6: '2400:cb00::/32' }).status, 0, 'and tried again the next time')
})

test('without the key Cloudflare is not in front, and removing the key switches it off', { skip: withoutBash }, async (t) => {
  const server = await serverWith(t)
  assert.equal(server.run({ V4: 'down' }).status, 0)
  assert.deepEqual([await server.written(), await server.reloads()], [undefined, 0])
  const other = await serverWith(t, KEY)
  assert.equal(other.run().status, 0)
  await rm(join(other.folder, 'cloudflare.key'))
  assert.equal(other.run().status, 0)
  assert.deepEqual([await other.written(), await other.reloads()], [undefined, 2])
  for (const change of ['removed', 'new']) {
    const late = await serverWith(t, KEY)
    assert.equal(late.run().status, 0)
    if (change === 'removed') await rm(join(late.folder, 'cloudflare.key'))
    else await writeFile(join(late.folder, 'cloudflare.changed'), '')
    if (change === 'removed') {
      const refused = late.run({ REFUSED: 'yes' })
      assert.notEqual(refused.status, 0)
      assert.match(refused.stdout, /STILL TRUSTED/)
    }
    const before = await late.reloads()
    assert.equal(late.run().status, 0)
    assert.equal(await late.reloads(), before + 1, 'what the web server did not take over is given to it again')
    assert.equal(late.run().status, 0)
    assert.equal(await late.reloads(), before + 1, 'and only once')
  }
  for (const key of ['short', 'a'.repeat(40) + ' x']) assert.notEqual((await serverWith(t, key)).run().status, 0, 'a key that is easy to guess or would break the file')
})
