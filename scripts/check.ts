/**
 * Everything GitHub checks, on this computer, before a push. GitHub runs the same parts from this file, so the two cannot drift apart.
 * Usage: npm run check                  every part that is possible here. Says what was left out
 *        npm run check -- code          only these parts, or groups of parts, and all of them have to be possible
 *        npm run check -- --again       also what has passed before. Otherwise a part is not run again until a file changes or the day is over
 */
import { execFileSync, spawn, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { ensureData } from './fetch-data.ts'

process.chdir(fileURLToPath(new URL('..', import.meta.url)))
const works = (command: string, ...args: string[]) => spawnSync(command, args, { stdio: 'ignore', timeout: 20_000 }).status === 0

type Part = {
  args: string[]
  /** Why it cannot run on this computer. */
  missing?: () => string | false
  /** Measures speed, so nothing else may run at the same time. */
  alone?: true
  /** Depends on more than the files here, so it is run every time. */
  always?: true
}
const PARTS: Record<string, Part> = {
  types: { args: ['node_modules/typescript/bin/tsc'] },
  contract: { args: ['scripts/contract.ts'], always: true },
  test: { args: ['--test', '--test-reporter=spec', ...readdirSync('test').filter((name) => name.endsWith('.test.ts')).map((name) => `test/${name}`)] },
  e2e: { args: ['scripts/e2e.ts'] },
  endurance: { args: ['scripts/endurance.ts'] },
  // Nobody needs Go to correct a card.
  go: { args: ['scripts/go.ts'], missing: () => !works(process.env.GO || 'go', 'version') && 'Go is missing, or too old and could not get the version in go.mod by itself. Only the Go code needs it: https://go.dev/dl' },
  docker: { args: ['scripts/image.ts'], missing: () => !works('docker', 'info') && 'Docker does not run' },
  load: {
    args: ['scripts/load.ts', 'USERS=200000', 'SECONDS=30'], alone: true,
    missing: () => process.platform !== 'linux' ? 'its limits only mean something on Linux' : !works(process.env.K6 || 'k6', 'version') && 'k6 is not installed',
  },
}
const GROUPS: Record<string, string[]> = { code: ['types', 'contract', 'test', 'e2e', 'endurance'] }

const given = process.argv.slice(2), again = given.includes('--again'), named = given.filter((word) => word !== '--again')
const unknown = named.find((name) => !(name in PARTS) && !(name in GROUPS))
if (unknown) throw new Error(`There is no part "${unknown}". Parts: ${Object.keys(PARTS).join(', ')}. Groups: ${Object.keys(GROUPS).join(', ')}`)
const chosen = named.length ? named.flatMap((name) => GROUPS[name] ?? [name]) : Object.keys(PARTS)

/** The content of every file, apart from texts for people, and what the results depend on besides. */
function stateOfFiles(): string {
  const state = createHash('sha256').update([process.version, process.platform, process.env.CADDY, new Date().toDateString()].join())
  const files = execFileSync('git', ['ls-files', '-co', '--exclude-standard', '-z'], { encoding: 'utf8', maxBuffer: 50 * 1024 * 1024 }).split('\0').filter((name) => name && !name.endsWith('.md'))
  for (const name of files.sort()) {
    let content: Buffer | string = 'deleted'
    try { content = readFileSync(name) } catch {}
    state.update(`\0${name}\0`).update(content)
  }
  return state.digest('hex')
}
const MEMORY = 'node_modules/.cache/check.json'
const state = stateOfFiles()
/** The state in which each part last passed. */
const passed: Record<string, string> = (() => { try { return JSON.parse(readFileSync(MEMORY, 'utf8')) } catch { return {} } })()

/** Only shows what a part said when it fails, and then not the hundreds of tests that passed. */
const run = (name: string) => new Promise<boolean>((done) => {
  const started = performance.now(), child = spawn(process.execPath, PARTS[name]!.args, { env: { ...process.env, FORCE_COLOR: '0' } })
  let said = ''
  for (const stream of [child.stdout, child.stderr]) stream.on('data', (chunk) => { said += chunk })
  child.on('close', (code) => {
    console.log(`${code === 0 ? 'ok      ' : 'FAILED  '} ${name} (${Math.round((performance.now() - started) / 1000)} s)`)
    const failures = said.indexOf('✖ failing tests')
    if (code !== 0) console.log(failures < 0 ? said : said.slice(failures))
    // How fast it was is worth reading also when it was fast enough.
    else if (PARTS[name]!.alone) console.log(said)
    const reasons = [...said.matchAll(/^\s*﹣ .+ # (.+?)\r?$/gm)].map((match) => match[1]!), notes = [...said.matchAll(/^Left out: (.+?)\r?$/gm)].map((match) => match[1]!)
    for (const reason of new Set(reasons)) console.log(`          ${reasons.filter((other) => other === reason).length} tests left out: ${reason}`)
    for (const note of notes) console.log(`          Left out: ${note}`)
    if (code === 0) passed[name] = state
    done(code === 0)
  })
})

const left: string[] = [], todo: string[] = []
for (const name of chosen) {
  const { missing, always } = PARTS[name]!
  if (!again && !always && passed[name] === state) { console.log(`ok       ${name} (exactly this has passed today)`); continue }
  const reason = missing?.()
  if (!reason) todo.push(name)
  else if (named.length) { console.error(`"${name}" cannot run: ${reason}`); process.exit(1) }
  else left.push(`LEFT OUT ${name}: ${reason}. GitHub checks it.`)
}
const started = performance.now()
if (todo.some((name) => name !== 'docker' && name !== 'go')) await ensureData()
let fine = !(await Promise.all(todo.filter((name) => !PARTS[name]!.alone).map(run))).includes(false)
// After a failure there is no need to wait for these.
for (const name of todo.filter((name) => PARTS[name]!.alone)) fine &&= await run(name)

mkdirSync('node_modules/.cache', { recursive: true })
writeFileSync(MEMORY, JSON.stringify(passed))
for (const line of left) console.log(line)
console.log(fine ? `Everything passed${left.length ? ', apart from what was left out' : ''} (${Math.round((performance.now() - started) / 1000)} s).` : 'Something failed. The reasons are above.')
if (!fine) process.exitCode = 1
