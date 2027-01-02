/** A copy of this project with hardly any cards, for tests that write to its folders. */
import { cp, mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { TestContext } from 'node:test'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))

export async function copyProject(t: TestContext, savedCards?: object): Promise<string> {
  const folder = await mkdtemp(join(tmpdir(), 'openptcg-'))
  t.after(() => rm(folder, { recursive: true, force: true }))
  for (const name of ['package.json', 'src', 'scripts', 'mapping', 'rules']) await cp(join(root, name), join(folder, name), { recursive: true })
  await symlink(join(root, 'node_modules'), join(folder, 'node_modules'), 'junction')
  await mkdir(join(folder, 'data'))
  if (savedCards) await writeFile(join(folder, 'data/base.json'), JSON.stringify(savedCards))
  return folder
}
