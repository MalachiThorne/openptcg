/** Runs the real script that creates an Oracle server, with a stand-in for Oracle's command-line tool, so nothing is created. */
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { chmod, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { fileURLToPath } from 'node:url'

const skip = process.platform === 'win32' && !process.env.MSYSTEM && 'Needs Git Bash on Windows'

// Oracle has two places. FULL lists the ones without room, and a launch in another place creates the server.
const ORACLE = `#!/bin/bash
echo "$*" >> "$STATE/calls"
case "$*" in
  *'join('*) echo 'place-1 place-2';;
  'iam availability-domain list'*) echo account;;
  'compute instance list '*) cat "$STATE/server" 2>/dev/null || echo 'Query returned empty result, no output to show.' >&2;;
  'compute instance launch'*)
    for place in $FULL; do case "$*" in *"$place"*) echo "\${PROBLEM:-Out of host capacity.}" >&2; exit 1;; esac; done
    while [ "$1" != --user-data-file ]; do shift; done; cp "$2" "$STATE/setup"; echo server > "$STATE/server";;
  'compute instance list-vnics'*) echo 192.0.2.7;;
  *' list '*) echo 'Query returned empty result, no output to show.' >&2; case "$*" in *image*) echo image;; esac;;
  *) echo id;;
esac
`

async function setUp(t: TestContext) {
  const folder = await mkdtemp(join(tmpdir(), 'openptcg-'))
  t.after(() => rm(folder, { recursive: true, force: true }))
  await writeFile(join(folder, 'oci'), ORACLE)
  await chmod(join(folder, 'oci'), 0o755)
  await writeFile(join(folder, 'key.pub'), 'ssh-ed25519 AAAA')
  await writeFile(join(folder, 'calls'), '')
  return {
    create: (settings: Record<string, string> = {}, domain = 'api.example.com') => spawnSync('bash', ['deploy/oracle/create.sh', domain, join(folder, 'key.pub').replaceAll('\\', '/')], {
      cwd: fileURLToPath(new URL('..', import.meta.url)), encoding: 'utf8',
      env: { ...process.env, PATH: folder + delimiter + process.env.PATH, STATE: folder.replaceAll('\\', '/'), FULL: '', PAUSE: '0', ...settings },
    }),
    read: (name: string) => readFile(join(folder, name), 'utf8'),
    launches: async () => (await readFile(join(folder, 'calls'), 'utf8')).split('\n').filter((line) => line.startsWith('compute instance launch')),
  }
}

test('passes the key for the tests to the server, and refuses a weak one', { skip }, async (t) => {
  const { create, read } = await setUp(t)
  assert.equal(create({ SKIP_LIMIT_KEY: 'short' }).status, 1)
  assert.equal(create({ SKIP_LIMIT_KEY: 'k'.repeat(32) }).status, 0)
  assert.match(await read('setup'), /SKIP_LIMIT_KEY: "k{32}"\n/)
})

test('creates one server, and running it again does not make a second', { skip }, async (t) => {
  const { create, read, launches } = await setUp(t)
  const first = create()
  assert.equal(first.status, 0, first.stdout + first.stderr)
  assert.match(first.stdout, /Your server: 192\.0\.2\.7/)
  assert.match((await launches())[0]!, /VM\.Standard\.A1\.Flex.*"ocpus":1,"memoryInGBs":2/)
  const setup = await read('setup')
  assert.match(setup, /PUBLIC_URL: https:\/\/api\.example\.com\n/)
  assert.match(setup, /SKIP_LIMIT_KEY: ""\n/)
  assert.doesNotMatch(setup, /: https:\/\/DOMAIN_HERE|^ +DOMAIN_HERE/m)
  assert.equal(create().status, 0)
  assert.equal((await launches()).length, 1)
})

test('tries the next place when one is full, and says so when all are', { skip }, async (t) => {
  const { create, launches } = await setUp(t)
  const full = create({ FULL: 'place-1 place-2' })
  assert.equal(full.status, 2)
  assert.match(full.stdout, /no free server left right now/)
  assert.equal(create({ FULL: 'place-1' }).status, 0)
  assert.equal((await launches()).length, 4)
})

test('a lost connection means trying again later, and not asking for a second server', { skip }, async (t) => {
  const { create, launches } = await setUp(t)
  const run = create({ FULL: 'place-1', PROBLEM: 'The request timed out. The operation may have completed.' })
  assert.equal(run.status, 2, run.stdout + run.stderr)
  assert.match(run.stdout, /Run this again in a few minutes/)
  assert.equal((await launches()).length, 1)
})

test('stops at any other problem and shows it', { skip }, async (t) => {
  const { create, launches } = await setUp(t)
  const run = create({ FULL: 'place-1', PROBLEM: 'NotAuthorized' })
  assert.equal(run.status, 1)
  assert.match(run.stdout, /NotAuthorized/)
  assert.equal((await launches()).length, 1)
})

test('refuses a server that would cost money and a domain that is not one', { skip }, async (t) => {
  const { create, read } = await setUp(t)
  assert.equal(create({ CPUS: '4' }).status, 1)
  assert.equal(create({ MEMORY: '24' }).status, 1)
  assert.equal(create({}, 'a/b; c').status, 1)
  assert.equal(await read('calls'), '')
})
