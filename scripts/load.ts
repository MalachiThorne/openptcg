/**
 * The standing load test: a rush of visitors against a server started here. docs/standards.md has the limits.
 * Usage: npm run load                            a million users in five minutes
 *        npm run load -- USERS=300000 SECONDS=60  one minute of a smaller rush
 * Needs k6 (https://k6.io) on the PATH, or its place in the variable K6. Only for a server of your own: never aim it at anybody else's.
 */
import { execFileSync, spawn } from 'node:child_process'
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { availableParallelism, tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const MOST_MEMORY_MB = 1000
const root = fileURLToPath(new URL('..', import.meta.url))
const settings = process.argv.slice(2)
const wrong = settings.find((setting) => !/^(USERS|SECONDS|ONLY)=\w+$/.test(setting))
if (wrong) throw new Error(`"${wrong}" is not a setting. Use USERS=, SECONDS= or ONLY=`)
const k6 = process.env.K6 || 'k6'
try { execFileSync(k6, ['version'], { stdio: 'ignore' }) } catch { throw new Error('k6 is missing. Get it from https://grafana.com/docs/k6/latest/set-up/install-k6/, or set K6 to where it is') }

/** Two processor cores for the server, as on the small server this is meant for, and the others for the visitors. Only Linux can do this. */
const cores = availableParallelism()
const pinned = process.platform === 'linux' && cores >= 4
const on = (list: string, command: string, args: string[]): [string, string[]] => (pinned ? ['taskset', ['-c', list, command, ...args]] : [command, args])

const folder = await mkdtemp(join(tmpdir(), 'openptcg-load-'))
await cp(join(root, 'data/prices.json'), join(folder, 'prices.json')).catch(() => console.log('No saved prices, so the answers are shorter than in real life'))
const [command, args] = on('0,1', process.execPath, ['src/server.ts'])
const server = spawn(command, args, { cwd: root, stdio: ['ignore', 'pipe', 'inherit'], env: { ...process.env, PORT: '0', METRICS_PORT: '0', PRICES: 'off', HISTORY: 'off', RATE_LIMIT: '30', CLIENT_IP_HEADER: 'X-Visitor', PRICES_DIR: folder } })
const closed = new Promise((resolve) => server.once('exit', resolve))

try {
  const api = await new Promise<string>((resolve, reject) => {
    let log = ''
    server.stdout.on('data', (chunk) => { log += chunk; const port = /cards on port (\d+)/.exec(log)?.[1]; if (port) resolve(`http://127.0.0.1:${port}`) })
    server.once('exit', (code) => reject(new Error(`The server stopped with code ${code}:\n${log}`)))
  })
  await writeFile(join(folder, 'pool.json'), JSON.stringify(await visitorsInterests(api)))
  const [runner, options] = on(`2-${cores - 1}`, k6, ['run', '--quiet', ...[`API=${api}`, `POOL=${join(folder, 'pool.json')}`, `OUT=${join(folder, 'result.json')}`, ...settings].flatMap((setting) => ['-e', setting]), 'load/rush.js'])
  const rush = spawn(runner, options, { cwd: root, stdio: 'inherit' })
  process.exitCode = await new Promise<number>((resolve) => rush.once('exit', (code) => resolve(code ?? 1)))
  // Only Linux keeps this number.
  const most = Number(/VmHWM:\s+(\d+)/.exec(await readFile(`/proc/${server.pid}/status`, 'utf8').catch(() => ''))?.[1]) / 1024
  console.log(!most ? 'The memory of the server was not checked. Only Linux says how much it used' : `The server used at most ${most.toFixed(0)} MB of memory`)
  if (!pinned) console.log('The server was not held to two processor cores. That takes Linux with at least 4')
  if (most > MOST_MEMORY_MB) { console.log(`FAILED: more than ${MOST_MEMORY_MB} MB of memory`); process.exitCode = 1 }
} finally {
  server.kill()
  await closed
  await rm(folder, { recursive: true, force: true })
}

/** What there is to ask for. It is asked slowly enough for the request limit by being many visitors. */
async function visitorsInterests(api: string) {
  let visitor = 0
  const get = async (path: string) => (await (await fetch(api + path, { headers: { 'X-Visitor': `192.0.2.${visitor++ % 250}` } })).json()) as { data: { id: string; name: string; total: number }[] }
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
