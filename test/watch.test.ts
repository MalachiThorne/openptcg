/** Runs the real check against a small made-up server, with a stand-in for GitHub's tool, so no issue is opened. */
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { chmod, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { fileURLToPath } from 'node:url'

const skip = process.platform === 'win32' && !process.env.MSYSTEM && 'Needs Git Bash on Windows'
const fresh = { updatedAt: '2027/03/01', stale: false }
const WELL = { cards: 21_673, prices: { tcgplayer: fresh, cardmarket: fresh } }

async function setUp(t: TestContext) {
  const folder = await mkdtemp(join(tmpdir(), 'openptcg-'))
  const state: { health: object; failures: number } = { health: WELL, failures: 0 }
  const server = createServer((request, response) => {
    if (state.failures-- > 0) { response.writeHead(502).end(); return }
    response.end(JSON.stringify(request.url === '/health' ? state.health : { data: { name: 'Charizard' } }))
  }).listen(0)
  await new Promise((resolve) => server.once('listening', resolve))
  t.after(async () => { server.close(); server.closeAllConnections(); await rm(folder, { recursive: true, force: true }) })
  await writeFile(join(folder, 'gh'), '#!/bin/sh\ncase "$2" in list) echo "$OPEN";; *) echo "$@" >> "$CALLS";; esac\n')
  await chmod(join(folder, 'gh'), 0o755)
  const calls = join(folder, 'calls')
  return {
    state, server,
    async watch(open = '', address = `http://localhost:${(server.address() as AddressInfo).port}`) {
      await writeFile(calls, '')
      const out = await new Promise<string>((resolve) => execFile('bash', ['deploy/watch.sh'], {
        cwd: fileURLToPath(new URL('..', import.meta.url)),
        env: { ...process.env, PATH: folder + delimiter + process.env.PATH, API_URL: address, OWNER: 'ann', PAUSE: '0', OPEN: open, CALLS: calls.replaceAll('\\', '/') },
      }, (error, stdout, stderr) => resolve(error ? `${stdout}${stderr} code ${error.code}` : stdout)))
      return { out, calls: await readFile(calls, 'utf8') }
    },
  }
}

test('says nothing while all is well, and closes the issue once it is again', { skip }, async (t) => {
  const { watch, state } = await setUp(t)
  assert.deepEqual(await watch(), { out: 'All is well.\n', calls: '' })
  assert.match((await watch('7')).calls, /^issue close 7 --comment All is well again/)
  state.failures = 3
  assert.equal((await watch()).calls, '', 'a short interruption is not a problem')
})

test('opens one issue for old prices or missing cards, and keeps it up to date', { skip }, async (t) => {
  const { watch, state } = await setUp(t)
  state.health = { ...WELL, prices: { tcgplayer: fresh, cardmarket: { updatedAt: '2027/02/20', stale: true } } }
  assert.match((await watch()).calls, /issue create .*Prices are too old: cardmarket \(2027\/02\/20\)[^]*@ann/)
  state.health = { ...WELL, cards: 5 }
  const second = (await watch('7')).calls
  assert.match(second, /^issue edit 7 --body Only 5 cards/)
  assert.doesNotMatch(second, /create/)
})

test('opens an issue when the API is down', { skip }, async (t) => {
  const { watch, state, server } = await setUp(t)
  state.failures = 1000
  assert.match((await watch()).calls, /issue create .*\/health answers 502/)
  const closed = `http://localhost:${(server.address() as AddressInfo).port}`
  server.close()
  server.closeAllConnections()
  assert.match((await watch('', closed)).calls, /issue create .*does not answer properly: fetch failed, ECONNREFUSED/)
})
