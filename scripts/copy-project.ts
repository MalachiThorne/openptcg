/** A copy of this project in a folder of its own, to put mistakes into. For scripts/faults.ts and scripts/compare-mistakes.ts. */
import { execFileSync } from 'node:child_process'
import { cp, mkdir, mkdtemp, rm, symlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

export const root = fileURLToPath(new URL('..', import.meta.url))

/** Everything git knows or would know, and the cards. */
export async function copyProject(): Promise<string> {
  const folder = await mkdtemp(join(tmpdir(), 'openptcg-faults-'))
  const files = execFileSync('git', ['ls-files', '-co', '--exclude-standard', '-z'], { cwd: root, encoding: 'utf8', maxBuffer: 50 * 1024 * 1024 }).split('\0').filter(Boolean)
  for (const name of [...files, 'data/base.json']) {
    await mkdir(dirname(join(folder, name)), { recursive: true })
    // A file that was deleted but not committed is still in the list.
    await cp(join(root, name), join(folder, name)).catch((error: NodeJS.ErrnoException) => { if (error.code !== 'ENOENT') throw error })
  }
  await symlink(join(root, 'node_modules'), join(folder, 'node_modules'), 'junction')
  return folder
}
export const removeCopy = (folder: string) => rm(folder, { recursive: true, force: true, maxRetries: 5 })
