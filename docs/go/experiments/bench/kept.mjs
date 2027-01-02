// Kept answers in both versions: the work for one that is sent again, and the memory with the store full. Without prices and limits, which Go does not have yet.
// Usage, in Linux, with a folder that has app/ (the repository at the same commit, with data/base.json) and openptcg (the Go program):
//   taskset -c 2-15 node kept.mjs work <folder> [starts] [turns]     both on core 0, asked in turn, so that whatever changes on the computer hits both
//   taskset -c 2-15 node kept.mjs memory <folder> [rounds]           both at the same time, each alone on a core of its own
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { mkdirSync, readFileSync, readdirSync } from 'node:fs'
import { Agent, get } from 'node:http'
import { buffer } from 'node:stream/consumers'
import { gunzipSync } from 'node:zlib'
const [, , what, folder, rounds = '5', turns = '12'] = process.argv, pause = (ms) => new Promise((done) => setTimeout(done, ms))
mkdirSync(folder + '/prices', { recursive: true })
async function start(side, port, core, settings = {}) {
  const begun = performance.now(), env = { ...process.env, PORT: port, PRICES: 'off', PRICES_DIR: folder + '/prices', HISTORY: 'off', RATE_LIMIT: '0', MAX_VISITOR_MS: '0', MAX_SEARCH_MS: '10000', ...settings }
  const server = spawn('taskset', ['-c', core, ...(side === 'Go' ? [folder + '/openptcg'] : [process.execPath, 'src/server.ts'])], { cwd: folder + '/app', env, stdio: 'ignore' }), agent = new Agent({ keepAlive: true, maxSockets: 8 })
  const ask = async (path, headers = {}) => { const [answer] = await once(get({ host: '127.0.0.1', port, path, agent, headers: { 'Accept-Encoding': 'gzip', ...headers } }), 'response'); return { status: answer.statusCode, etag: answer.headers.etag, body: await buffer(answer) } }
  while (await ask('/health').then(() => false, () => true)) { if (performance.now() - begun > 30_000) throw new Error(side + ' does not start'); await pause(50) }
  return {
    side, ask,
    /** Processor time of all threads in µs, as Linux counts it. */
    time: () => readdirSync(`/proc/${server.pid}/task`).reduce((sum, thread) => sum + Number(readFileSync(`/proc/${server.pid}/task/${thread}/schedstat`, 'utf8').split(' ')[0]), 0) / 1000,
    megabytes: (name = 'VmRSS') => Math.round(Number(new RegExp(`${name}:\\s+(\\d+)`).exec(readFileSync(`/proc/${server.pid}/status`, 'utf8'))[1]) / 1024),
    stop: async () => { agent.destroy(); server.kill(); await once(server, 'exit') },
  }
}
/** Eight at a time, as through eight connections of a proxy. */
async function all(count, one) { let next = 0; await Promise.all(Array.from({ length: 8 }, async () => { while (next < count) await one(next++) })) }
const middle = (values) => { const v = values.toSorted((a, b) => a - b); return v[v.length >> 1] }, range = (values, digits) => `${middle(values).toFixed(digits)} (${Math.min(...values).toFixed(digits)}-${Math.max(...values).toFixed(digits)})`
function table(rows, digits) { console.log('| | TypeScript | Go |\n|---|---|---|'); for (const [name, sides] of rows) console.log(`| ${name} | ${range(sides.TypeScript, digits)} | ${range(sides.Go, digits)} |`) }
const add = (rows, name, side, value) => { const row = rows.get(name) ?? { TypeScript: [], Go: [] }; row[side].push(value); rows.set(name, row) }

async function work() {
  const KINDS = { card: (i) => `/v2/cards/base1-${1 + i % 102}`, 'card, already known (304)': (i) => `/v2/cards/base1-${1 + i % 102}`, sets: () => '/v2/sets', 'page of 250 cards': (i) => `/v2/cards?page=${1 + i % 20}` }, REQUESTS = 3000, rows = new Map()
  for (let nth = 0; nth < Number(rounds); nth++) {
    const sides = nth % 2 ? ['Go', 'TypeScript'] : ['TypeScript', 'Go'], servers = []
    for (const [i, side] of sides.entries()) servers.push(await start(side, 3396 + i, '0'))
    for (const [name, pathOf] of Object.entries(KINDS)) {
      const known = name.includes('304'), tags = [], prints = []
      for (const { ask } of servers) { const made = []; await all(102, async (i) => { const { status, etag, body } = await ask(pathOf(i)); if (status !== 200) throw new Error(`${pathOf(i)}: ${status}`); tags[i] = etag; made[i] = createHash('sha256').update(body.length > 1024 || body[0] === 0x1f ? gunzipSync(body) : body).digest('hex') }); prints.push(made.join()) }
      if (prints[0] !== prints[1]) throw new Error(`${name}: not the same content`)
      const own = { TypeScript: [], Go: [] }, turn = async ({ ask, time }) => {
        const before = time()
        await all(REQUESTS, async (i) => { const { status } = await ask(pathOf(i), known ? { 'If-None-Match': tags[i % 102] } : {}); if (status !== (known ? 304 : 200)) throw new Error(`${pathOf(i)}: ${status}`) })
        return (time() - before) / REQUESTS
      }
      for (const server of servers) for (let i = 0; i < 2; i++) await turn(server)
      for (let i = 0; i < Number(turns); i++) for (const server of i % 2 ? servers.toReversed() : servers) own[server.side].push(await turn(server))
      for (const side of sides) add(rows, `${name}, µs`, side, own[side].reduce((a, b) => a + b, 0) / own[side].length)
    }
    for (const { stop } of servers) await stop()
  }
  table(rows, 1)
}

async function memory() {
  const rows = new Map()
  for (let round = 0; round < Number(rounds); round++) for (const megabytes of ['64', '0']) await Promise.all(['TypeScript', 'Go'].map(async (side, i) => {
    const server = await start(side, 3396 + i, String(round % 2 ? 2 - i * 2 : i * 2), { ANSWER_MEMORY_MB: megabytes }), { ask } = server
    const note = (name) => add(rows, `${megabytes} MB for answers: ${name}`, side, server.megabytes())
    const good = async (path) => { const { status } = await ask(path); if (status !== 200) throw new Error(`${path}: ${status}`) }
    await pause(5000)
    note('at rest')
    // 60,000 short answers and 600 long ones, about twice what there is room for.
    await all(60_000, (i) => good(`/v2/cards/base1-${1 + i % 102}?n=${i}`))
    await all(600, (i) => good(`/v2/cards?page=${1 + i % 80}&n=${i}`))
    note('just filled')
    await pause(5000)
    note('filled, 5 s later')
    // What people do next: most of it kept, a tenth new.
    await all(40_000, (i) => good(i % 10 ? `/v2/cards/base1-${1 + i % 102}` : `/v2/cards?q=name:char*&pageSize=20&n=${i}`))
    note('after use')
    add(rows, `${megabytes} MB for answers: most of all`, side, server.megabytes('VmHWM'))
    await server.stop()
  }))
  table(rows, 0)
}
await { work, memory }[what]()
process.exit()
