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
  node: 'if [ "$1" = -p ]; then cat; else [ "$3" != new ]; fi',
}

/** Releases a version that does not work, over the version in `live`. */
async function failedRelease(t: TestContext, live: string, hook = 'https://hook.example') {
  const folder = await mkdtemp(join(tmpdir(), 'openptcg-'))
  t.after(() => rm(folder, { recursive: true, force: true }))
  for (const [name, script] of Object.entries(STAND_INS)) {
    await writeFile(join(folder, name), `#!/bin/sh\n${script}\n`)
    await chmod(join(folder, name), 0o755)
  }
  return spawnSync('bash', ['deploy/deploy.sh'], {
    cwd: fileURLToPath(new URL('..', import.meta.url)), encoding: 'utf8',
    env: { ...process.env, PATH: folder + delimiter + process.env.PATH, IMAGE: 'image', VERSION: 'new', API_URL: 'https://api.example', DEPLOY_HOOK_URL: hook, LIVE: live },
  })
}

test('a release that does not work is taken back', { skip }, async (t) => {
  const run = await failedRelease(t, 'old')
  assert.equal(run.status, 1)
  assert.match(run.stdout, /live now points to image@sha256:abc123\nold is live again/)
})

test('taking a release back does not claim success when the old version is unknown', { skip }, async (t) => {
  const run = await failedRelease(t, '')
  assert.equal(run.status, 1)
  assert.match(run.stdout, /live now points to image@sha256:abc123/)
  assert.doesNotMatch(run.stdout, /live again/)
  assert.match(run.stdout, /could not be confirmed/)
})

test('a host without a deploy hook is released to as well, and still checked', { skip }, async (t) => {
  const run = await failedRelease(t, 'old', '')
  assert.equal(run.status, 1)
  assert.match(run.stdout, /No deploy hook is set[^]*live now points to image@sha256:abc123[^]*old is live again/)
})
