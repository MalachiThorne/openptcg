/** Runs the real deploy script with stand-ins for docker, curl and node, so nothing is released. */
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { chmod, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { fileURLToPath } from 'node:url'

const skip = process.platform === 'win32' && !process.env.MSYSTEM && 'Needs Git Bash on Windows'

const STAND_INS = {
  docker: 'case "$3" in inspect) echo "Digest: sha256:abc123";; create) echo "live now points to $6";; esac',
  // The live address says which version runs, or nothing when LIVE is empty. The deploy hook always accepts.
  curl: 'case "$*" in */health*) [ -n "$LIVE" ] && echo "$LIVE";; esac',
  // "node -p" reads that version. "node scripts/smoke.ts <address> <version>" passes for anything but the new version, as smoke.ts does.
  node: 'if [ "$1" = -p ]; then cat; elif [ "$1" = scripts/e2e.ts ]; then echo "end-to-end tests"; [ -z "$E2E_FAILS" ]; else [ "$3" != new ]; fi',
}

/** Releases over the version in `live`. The version "new" does not work, any other does. */
async function release(t: TestContext, live: string, { hook = 'https://hook.example', ...settings }: Record<string, string> = {}) {
  const folder = await mkdtemp(join(tmpdir(), 'openptcg-'))
  t.after(() => rm(folder, { recursive: true, force: true }))
  for (const [name, script] of Object.entries(STAND_INS)) {
    await writeFile(join(folder, name), `#!/bin/sh\n${script}\n`)
    await chmod(join(folder, name), 0o755)
  }
  return spawnSync('bash', ['deploy/deploy.sh'], {
    cwd: fileURLToPath(new URL('..', import.meta.url)), encoding: 'utf8',
    env: { ...process.env, PATH: folder + delimiter + process.env.PATH, IMAGE: 'image', VERSION: 'new', API_URL: 'https://api.example', DEPLOY_HOOK_URL: hook, SKIP_LIMIT_KEY: '', LIVE: live, ...settings },
  })
}

test('a release that does not work is taken back', { skip }, async (t) => {
  const run = await release(t, 'old')
  assert.equal(run.status, 1)
  assert.match(run.stdout, /live now points to image@sha256:abc123\nold is live again/)
})

test('taking a release back does not claim success when the old version is unknown', { skip }, async (t) => {
  const run = await release(t, '')
  assert.equal(run.status, 1)
  assert.match(run.stdout, /live now points to image@sha256:abc123/)
  assert.doesNotMatch(run.stdout, /live again/)
  assert.match(run.stdout, /could not be confirmed/)
})

test('a host without a deploy hook is released to as well, and still checked', { skip }, async (t) => {
  const run = await release(t, 'old', { hook: '' })
  assert.equal(run.status, 1)
  assert.match(run.stdout, /No deploy hook is set[^]*live now points to image@sha256:abc123[^]*old is live again/)
})

test('with the key, a release also has to pass the end-to-end tests', { skip }, async (t) => {
  const good = await release(t, 'old', { VERSION: 'good', SKIP_LIMIT_KEY: 'key' })
  assert.equal(good.status, 0, good.stdout + good.stderr)
  assert.match(good.stdout, /end-to-end tests\ngood is live/)
  const bad = await release(t, 'old', { VERSION: 'good', SKIP_LIMIT_KEY: 'key', E2E_FAILS: 'yes' })
  assert.equal(bad.status, 1)
  assert.match(bad.stdout, /Trying once more[^]*live now points to image@sha256:abc123[^]*old is live again/)
})
