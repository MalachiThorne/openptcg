/**
 * Compares docs/openapi.yaml with the version on main, and fails when a change would break an app that works today:
 * an address, parameter, field or header that is gone or renamed, another type, something that is now required, or a field that is no longer guaranteed.
 * Usage: npm run contract [-- <commit or branch to compare with>]
 * On GitHub it compares with the branch that the pull request goes to. A break that is meant to be goes into docs/breaking-changes.txt.
 */
import { execFile, spawnSync } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

const root = fileURLToPath(new URL('..', import.meta.url))
const DESCRIPTION = 'docs/openapi.yaml'

/** oasdiff finds these harmless or only worth a note. For an API that replaces another one they are not. */
const ALSO_BREAKING = [
  'response-optional-property-removed', 'response-property-enum-value-removed', 'optional-response-header-removed', 'response-non-success-status-removed',
  'request-parameter-default-value-added', 'request-parameter-default-value-changed', 'request-parameter-default-value-removed',
  'api-path-removed-with-deprecation', 'api-removed-with-deprecation', 'request-parameter-removed-with-deprecation',
]

const oasdiff = (folder: string, ...args: string[]) => promisify(execFile)(process.execPath, [join(root, 'node_modules/@oasdiff/oasdiff/bin/oasdiff.js'), ...args], { cwd: folder, maxBuffer: 50 * 1024 * 1024 })

/** Every change between two descriptions that can break an app, in words. */
export async function breakingChanges(before: string, after: string): Promise<string[]> {
  const folder = await mkdtemp(join(tmpdir(), 'openptcg-contract-'))
  try {
    await Promise.all([['before.yaml', before], ['after.yaml', after], ['levels.txt', ALSO_BREAKING.map((name) => `${name} err\n`).join('')]].map(([name, text]) => writeFile(join(folder, name!), text!)))
    const { stdout } = await oasdiff(folder, 'breaking', 'before.yaml', 'after.yaml', '--format', 'json', '--severity-levels', 'levels.txt')
      .catch((error: Error) => { throw new Error(`The two descriptions could not be compared. Did you run "npm ci"?\n${error.message}`) })
    const changes = JSON.parse(stdout) as { operation?: string; path?: string; text: string }[]
    return [...new Set(changes.map(({ operation = '', path = '', text }) => `${operation} ${path}: ${text}`.trim()))].sort()
  } finally {
    await rm(folder, { recursive: true, force: true })
  }
}

/** The changes that docs/breaking-changes.txt does not give a reason for. */
export function unexplained(changes: readonly string[], file: string): string[] {
  const explained = new Set(file.split(/\r?\n/).filter((line) => !line.startsWith('#')).flatMap((line) => {
    const [change = '', reason = ''] = line.split(' BECAUSE ')
    return reason.trim().length >= 10 ? [change.trim()] : []
  }))
  return changes.filter((change) => !explained.has(change))
}

const git = (...args: string[]) => {
  const { status, stdout } = spawnSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 50 * 1024 * 1024 })
  return status === 0 ? stdout : undefined
}
/** What to compare with. Locally that is where this branch left main, so that what others added since is not missed here. */
function base(): string | undefined {
  if (process.argv[2]) return process.argv[2]
  const target = process.env.GITHUB_BASE_REF
  if (target) return git('fetch', '--quiet', '--depth=1', 'origin', target) === undefined ? undefined : 'FETCH_HEAD'
  return ['origin/main', 'main'].map((name) => git('merge-base', 'HEAD', name)?.trim()).find(Boolean)
}

if (import.meta.main) {
  // Other programs read this file too, to make a client or a page from it.
  await oasdiff(root, 'validate', DESCRIPTION).catch(({ stdout, stderr }: { stdout: string; stderr: string }) => { console.error(`${DESCRIPTION} is not proper OpenAPI:\n${stdout}${stderr}`); process.exit(1) })
  const from = base(), before = from && git('show', `${from}:${DESCRIPTION}`)
  if (!before) {
    console.error(`There is no earlier ${DESCRIPTION} to compare with${from ? ` in ${from}` : ', because git does not know the branch main'}.`)
    process.exit(1)
  }
  const changes = await breakingChanges(before, await readFile(join(root, DESCRIPTION), 'utf8'))
  const left = unexplained(changes, await readFile(join(root, 'docs/breaking-changes.txt'), 'utf8'))
  if (left.length) {
    console.error(`These changes to ${DESCRIPTION} can break apps that work today:\n\n${left.join('\n')}\n\nTake them back. If one has to be, add its line to docs/breaking-changes.txt, followed by " BECAUSE " and the reason.`)
    process.exitCode = 1
  } else console.log(changes.length ? `${changes.length} changes that can break an app, each with a reason in docs/breaking-changes.txt.` : 'Nothing that apps rely on has changed.')
}
