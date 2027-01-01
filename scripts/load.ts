/**
 * The standing load test: a rush of visitors against a server started here. docs/standards.md has the limits.
 * Usage: npm run load                            a million users in five minutes
 *        npm run load -- USERS=300000 SECONDS=60  one minute of a smaller rush
 *        npm run load -- --https                 over HTTPS, and every visitor makes a connection of their own
 *        npm run load -- --cloudflare            as with Cloudflare in front: over a few HTTPS connections that stay open, and only what it has no copy of
 *        npm run load -- --cloudflare COPIES=off the same connections, but every request reaches the server
 * Needs k6 (https://k6.io) on the PATH, or its place in the variable K6. HTTPS also needs Caddy (https://caddyserver.com), or its place in CADDY, and `npm ci`.
 * Only for a server of your own: never aim it at anybody else's.
 */
import { execFileSync, spawn, type ChildProcess } from 'node:child_process'
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { availableParallelism, tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
// @ts-expect-error k6 reads this file too, and it knows no types.
import { kindsOf, pickFrom } from '../load/crowd.js'
import type { Front } from './front.ts'

const MOST_MEMORY_MB = 1000
const root = fileURLToPath(new URL('..', import.meta.url))
const given = process.argv.slice(2)
const through = given.includes('--https') ? 'https' : given.includes('--cloudflare') ? 'cloudflare' : 'http'
const settings = given.filter((setting) => setting !== `--${through}`)
const wrong = settings.find((setting) => !/^(USERS|SECONDS|ONLY|COPIES)=\w+$/.test(setting))
if (wrong) throw new Error(`"${wrong}" is not a setting. Use USERS=, SECONDS=, ONLY= or COPIES=off, and --https or --cloudflare`)
/** Caddy replaces the second one, so there nobody can choose it. */
const visitorHeader = through === 'http' ? 'X-Visitor' : 'X-Forwarded-For'
const k6 = process.env.K6 || 'k6'
try { execFileSync(k6, ['version'], { stdio: 'ignore' }) } catch { throw new Error('k6 is missing. Get it from https://grafana.com/docs/k6/latest/set-up/install-k6/, or set K6 to where it is') }

/** Two processor cores for the server, as on the small server this is meant for, and the others for the visitors. Only Linux can do this. */
const cores = availableParallelism()
const pinned = process.platform === 'linux' && cores >= 4
const on = (list: string, command: string, args: string[]): [string, string[]] => (pinned ? ['taskset', ['-c', list, command, ...args]] : [command, args])

const folder = await mkdtemp(join(tmpdir(), 'openptcg-load-'))
await cp(join(root, 'data/prices.json'), join(folder, 'prices.json')).catch(() => console.log('No saved prices, so the answers are shorter than in real life'))
const [command, args] = on('0,1', process.execPath, ['src/server.ts'])
const server = spawn(command, args, { cwd: root, stdio: ['ignore', 'pipe', 'inherit'], env: { ...process.env, PORT: '0', METRICS_PORT: '0', PRICES: 'off', HISTORY: 'off', RATE_LIMIT: '30', CLIENT_IP_HEADER: visitorHeader, PRICES_DIR: folder } })
const closed = new Promise((resolve) => server.once('exit', resolve))
let front: Front | undefined

try {
  const api = await new Promise<string>((resolve, reject) => {
    let log = ''
    server.stdout.on('data', (chunk) => { log += chunk; const port = /cards on port (\d+)/.exec(log)?.[1]; if (port) resolve(`http://127.0.0.1:${port}`) })
    server.once('exit', (code) => reject(new Error(`The server stopped with code ${code}:\n${log}`)))
  })
  // Only what HTTPS needs is installed, so the plain test works without `npm ci`.
  if (through !== 'http') front = await (await import('./front.ts')).startFront({ api, folder: join(folder, 'front'), cores: pinned ? '0,1' : undefined, cloudflare: ['127.0.0.0/8', '::1/128'] })
  const pool = await visitorsInterests(api)
  await writeFile(join(folder, 'pool.json'), JSON.stringify(pool))
  const copies = through === 'cloudflare' && !settings.includes('COPIES=off')
  if (copies) await writeFile(join(folder, 'left.json'), JSON.stringify(leftByCopies(pool)))
  const programs = { 'The API': server, ...(front && { Caddy: front.process }) }
  const before = await workOf(programs), started = performance.now()
  const [runner, options] = on(`2-${cores - 1}`, k6, ['run', '--quiet', ...[`API=${front?.address ?? api}`, `THROUGH=${through}`, `KEY=${front?.key ?? ''}`, ...(copies ? [`LEFT=${join(folder, 'left.json')}`] : []), `POOL=${join(folder, 'pool.json')}`, `OUT=${join(folder, 'result.json')}`, ...settings].flatMap((setting) => ['-e', setting]), 'load/rush.js'])
  const rush = spawn(runner, options, { cwd: root, stdio: 'inherit' })
  process.exitCode = await new Promise<number>((resolve) => rush.once('exit', (code) => resolve(code ?? 1)))
  // Only Linux keeps these numbers.
  const after = await workOf(programs), seconds = (performance.now() - started) / 1000
  for (const [name, { cpu }] of Object.entries(after)) console.log(`${name} kept ${((cpu - before[name]!.cpu) / seconds * 100).toFixed(0)}% of one processor core busy and used at most ${after[name]!.memory.toFixed(0)} MB of memory`)
  const most = Object.values(after).reduce((sum, { memory }) => sum + memory, 0)
  if (!most) console.log('The memory of the server was not checked. Only Linux says how much it used')
  if (!pinned) console.log('The server was not held to two processor cores. That takes Linux with at least 4')
  if (most > MOST_MEMORY_MB) { console.log(`FAILED: more than ${MOST_MEMORY_MB} MB of memory`); process.exitCode = 1 }
} finally {
  await front?.stop()
  server.kill()
  await closed
  await rm(folder, { recursive: true, force: true })
}

/** Seconds of processor time so far, and the most memory in MB. */
async function workOf(programs: Record<string, ChildProcess>): Promise<Record<string, { cpu: number; memory: number }>> {
  const read = (pid: number | undefined, file: string) => readFile(`/proc/${pid}/${file}`, 'utf8').catch(() => '')
  return Object.fromEntries(await Promise.all(Object.entries(programs).map(async ([name, { pid }]) => {
    // The name of the program, in brackets, may contain spaces. Linux counts in hundredths of a second.
    const [user, system] = (await read(pid, 'stat')).replace(/^.*\) /s, '').split(' ').slice(11, 13).map(Number)
    return [name, { cpu: ((user ?? 0) + (system ?? 0)) / 100, memory: Number(/VmHWM:\s+(\d+)/.exec(await read(pid, 'status'))?.[1] ?? 0) / 1024 }]
  })))
}

/**
 * The requests that Cloudflare passes on, because it has no copy that is under 5 minutes old, which is what our answers allow. A 404 is never kept.
 * It counts as one place with one memory. Cloudflare has many, which ask each other first once Smart Tiered Cache is on.
 */
function leftByCopies(pool: object) {
  const number = (name: string, usual: number) => Number(settings.find((setting) => setting.startsWith(`${name}=`))?.split('=')[1] ?? usual)
  const perSecond = Math.ceil(number('USERS', 1_000_000) / 300), growing = 10, whole = growing + number('SECONDS', 300), STEP = 5
  const only = settings.find((setting) => setting.startsWith('ONLY='))?.slice(5)
  const all = kindsOf(pool) as [number, string, () => string][], kinds = all.filter(([, name]) => !only || name === only)
  const keptSince = new Map<string, number>(), requests: [string, string][] = [], steps: { rate: number; seconds: number }[] = []
  for (let second = 0; second < whole; second++) {
    const asked = Math.round(perSecond * Math.min(1, (second + 0.5) / growing)), before = requests.length
    for (let i = 0; i < asked; i++) {
      const [, name, make] = pickFrom(kinds) as (typeof all)[number], address = make()
      if (name !== 'missing' && second - (keptSince.get(address) ?? -Infinity) < 300) continue
      keptSince.set(address, second)
      requests.push([name, address])
    }
    const step = steps[Math.floor(second / STEP)] ??= { rate: 0, seconds: 0 }
    step.rate += requests.length - before
    step.seconds++
  }
  return { requests, steps: steps.map(({ rate, seconds }) => ({ rate: Math.round(rate / seconds), seconds })) }
}

/** What there is to ask for. It is asked slowly enough for the request limit by being many visitors. */
async function visitorsInterests(api: string) {
  let visitor = 0
  const get = async (path: string) => (await (await fetch(api + path, { headers: { [visitorHeader]: `192.0.2.${visitor++ % 250}` } })).json()) as { data: { id: string; name: string; total: number }[] }
  const cards = async (version: string) => {
    const all = []
    for (let page = 1; ; page++) {
      const { data } = await get(`${version}/cards?pageSize=250&page=${page}&select=id,name`)
      all.push(...data)
      if (data.length < 250) return all
    }
  }
  const sets = async (version: string) => (await get(`${version}/sets?orderBy=-releaseDate`)).data.map(({ id }) => ({ id }))
  const en = await cards('/v2'), ja = await cards('/ja/v2')
  return { cards: shuffled(en.map(({ id }) => id)), names: shuffled([...new Set(en.map(({ name }) => name))]), sets: await sets('/v2'), jaCards: shuffled(ja.map(({ id }) => id)), jaSets: await sets('/ja/v2') }
}

/** The same order every time, so that two runs have the same popular cards. */
function shuffled<T>(list: T[]): T[] {
  let seed = 1
  for (let i = list.length - 1; i > 0; i--) {
    seed = (seed * 48271) % 2147483647
    const j = seed % (i + 1);
    [list[i], list[j]] = [list[j]!, list[i]!]
  }
  return list
}
