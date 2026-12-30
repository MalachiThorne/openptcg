import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { test } from 'node:test'
import { copyProject } from './project.ts'

test('an update never moves this project itself to another commit', async (t) => {
  const project = await copyProject(t)
  const git = (...args: string[]) => {
    const run = spawnSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', ...args], { cwd: project, encoding: 'utf8' })
    assert.equal(run.status, 0, run.stderr)
    return run.stdout.trim()
  }
  git('init', '-q', '-b', 'my-work')
  git('commit', '-q', '--allow-empty', '-m', 'First')
  git('remote', 'add', 'origin', '.')
  // What is left when somebody copies the folder without its .git, so git would use the project around it.
  await mkdir(join(project, 'data/tcgdex'))
  await writeFile(join(project, 'data/tcgdex/README.md'), '')
  const run = spawnSync(process.execPath, ['scripts/update.ts'], { cwd: project, encoding: 'utf8' })
  assert.notEqual(run.status, 0)
  assert.equal(git('branch', '--show-current'), 'my-work')
  assert.match(run.stderr, /already exists and is not an empty directory/)
})
