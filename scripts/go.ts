/**
 * Checks the Go code: its format, two programs that look for mistakes, the tests, and that it uses no library besides those in docs/go/libraries.txt.
 * Usage: npm run check -- go     needs Go, from https://go.dev/dl. GO can name the program when it is not on the PATH
 * GitHub also runs the tests with -race and builds for every platform, see .github/workflows/ci.yml.
 */
import { execFile } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

/** Run from outside go.mod, so that what it uses itself does not look like ours. */
const STATICCHECK = 'honnef.co/go/tools/cmd/staticcheck@v0.8.2'

export type Library = { Path: string; Version?: string }
/** What we use of `go mod edit -json`. */
export type GoMod = { Require?: Library[] | null; Replace?: { Old: Library; New: Library }[] | null }

/**
 * What is wrong with the libraries in go.mod, in plain words.
 * go.mod has to name every library that gets into the program, also those that others bring, or Go refuses to build. `go list -m all` would be no help:
 * it also names 15 that only the makers of modernc.org/sqlite use, for building and testing it.
 */
export function libraryProblems(ours: GoMod, approved: string, sqlite: GoMod | undefined): string[] {
  const names = new Set(approved.split('\n').map((line) => line.replace(/#.*/, '').trim().split(/\s+/)[0]!).filter(Boolean))
  const used = ours.Require ?? [], libc = (mod: GoMod | undefined) => mod?.Require?.find(({ Path }) => Path === 'modernc.org/libc')?.Version
  return [
    ...used.filter(({ Path }) => !names.has(Path)).map(({ Path }) => `go.mod uses ${Path}, which is not in docs/go/libraries.txt. Do without it, or ask the maintainer first.`),
    ...(ours.Replace ?? []).map(({ Old, New }) => `go.mod puts ${New.Path} in the place of ${Old.Path}. Use the library itself, so that everybody can see what is used.`),
    ...(sqlite && libc(ours) !== libc(sqlite) ? [`go.mod has modernc.org/libc ${libc(ours)}, but modernc.org/sqlite needs exactly ${libc(sqlite)}: go get modernc.org/libc@${libc(sqlite)}`] : []),
  ]
}

const root = fileURLToPath(new URL('..', import.meta.url)), go = process.env.GO || 'go'
/** What a program said, and whether it was content. */
const run = (program: string, args: string[], env: Record<string, string> = {}) => new Promise<{ fine: boolean; out: string; said: string }>((done) => {
  execFile(program, args, { cwd: root, env: { ...process.env, ...env }, maxBuffer: 50 * 1024 * 1024 }, (error, out, problems) => done({ fine: !error, out, said: (out + problems).trim() || (error?.message ?? '') }))
})
/** For what has to work before anything can be checked. */
async function read(args: string[]): Promise<string> {
  const { fine, out, said } = await run(go, args)
  if (!fine) throw new Error(`"go ${args.join(' ')}" failed:\n${said}`)
  return out.trim()
}

async function format(): Promise<string> {
  // The trial programs of the plan are modules of their own.
  const files = (await run('git', ['ls-files', '-co', '--exclude-standard', '--deduplicate', '*.go', ':!docs'])).out.split('\n').filter(Boolean)
  const { fine, said } = await run(join(await read(['env', 'GOROOT']), 'bin', 'gofmt'), ['-l', ...files])
  return fine && said ? `These files are not in Go's usual format. Repair them with "go fmt ./...":\n${said}` : fine ? '' : said
}
async function libraries(): Promise<string> {
  const ours = JSON.parse(await read(['mod', 'edit', '-json'])) as GoMod
  const sqlite = ours.Require?.find(({ Path }) => Path === 'modernc.org/sqlite')
  const its = sqlite && (JSON.parse(await read(['mod', 'download', '-json', `${sqlite.Path}@${sqlite.Version}`])) as { GoMod: string }).GoMod
  return libraryProblems(ours, await readFile(join(root, 'docs/go/libraries.txt'), 'utf8'), its === undefined ? undefined : JSON.parse(await read(['mod', 'edit', '-json', its]))).join('\n')
}
const passes = async (args: string[], env?: Record<string, string>) => { const { fine, said } = await run(go, args, env); return fine ? '' : said }

if (import.meta.main) {
  // Without this, staticcheck would be built with the Go of this computer, and an older one cannot read newer code.
  const version = await read(['env', 'GOVERSION'])
  const checks: Record<string, () => Promise<string>> = {
    format, libraries,
    'go vet': () => passes(['vet', './...']),
    staticcheck: () => passes(['run', STATICCHECK, './...'], { GOTOOLCHAIN: version }),
    tests: () => passes(['test', './...']),
  }
  const found = await Promise.all(Object.entries(checks).map(async ([name, check]) => [name, await check().catch((error: Error) => error.message)] as const))
  for (const [name, problem] of found) console.log(problem ? `FAILED   ${name}\n${problem}` : `ok       ${name}`)
  if (found.some(([, problem]) => problem)) process.exitCode = 1
}
