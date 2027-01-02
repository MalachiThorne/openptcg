// The parts of both.sh. BENCH_HOME is the folder with app/ and prices/.
//   node both.mjs questions <file>                  writes the fixed list of questions, with the cards and sets that the TypeScript server has
//   node both.mjs measure <file> <server> [share]   starts "node" or another program alone on core 0, and asks all of them. Runs on other cores, see both.sh. A share of 0.05 is a quick try
//   node both.mjs table <output of all rounds>      the middle value and the range of each side
//
// What makes it fair:
// - Both get the same questions in the same order, from a fixed list, and a fixed number of them. In a short stretch of time Go's garbage collection runs once or not at all, and that made its numbers jump up to twofold.
// - Everything is asked once as a warm-up before anything counts. Twenty questions of each kind are too few for Node to have compiled its code.
// - Each address is used once. Otherwise the TypeScript server makes one answer for all who ask for it at the same moment, which looks like less work.
// - The work is the processor time of all threads of the server, in nanoseconds, as Linux counts it.
// - A fingerprint of the content of all answers to each kind, unpacked. Who answers something else is not faster.
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { Agent, get } from 'node:http'
import { loadavg } from 'node:os'
import { buffer } from 'node:stream/consumers'
import { gunzipSync } from 'node:zlib'

const [, , what, file, program = 'node', share = '1'] = process.argv, home = process.env.BENCH_HOME, port = 3397
const agent = new Agent({ keepAlive: true, maxSockets: 8 })
const pause = (ms) => new Promise((done) => setTimeout(done, ms))
/** About a second of work for each kind on the TypeScript side. */
const TIMES = { card: 4000, name: 2500, word: 2500, set: 1300, sets: 600, page: 150, list: 6000, rare: 1100, japanese: 3000, missing: 6000, 'whole set': 200, 'version 1 card': 4000, 'version 1 search': 60, 'slow search': 24, 'usual mix': 3000 }

async function ask(path) {
  const [answer] = await once(get({ host: '127.0.0.1', port, path, agent, headers: { 'Accept-Encoding': 'gzip' } }), 'response'), sent = await buffer(answer)
  return { status: answer.statusCode, sent: sent.length, content: answer.headers['content-encoding'] === 'gzip' ? gunzipSync(sent) : sent }
}
const json = async (path) => JSON.parse((await ask(path)).content)

/** No prices, past prices, limits and kept answers: only work that both can do. A search that waits for the core must not become a quick 400. */
async function start() {
  const settings = { PORT: port, PRICES: 'off', PRICES_DIR: home + '/prices', HISTORY: 'off', RATE_LIMIT: '0', MAX_VISITOR_MS: '0', MAX_SEARCH_MS: '10000', ANSWER_MEMORY_MB: '0' }, begun = performance.now()
  const server = spawn('taskset', ['-c', '0', ...(program === 'node' ? [process.execPath, 'src/server.ts'] : [program])], { cwd: home + '/app', env: { ...process.env, ...settings }, stdio: 'ignore' })
  while (await ask('/health').then(() => false, () => true)) {
    if (server.exitCode !== null) throw new Error(`${program} ended by itself`)
    await pause(20)
  }
  return { server, firstAnswer: Math.round(performance.now() - begun) }
}
async function stop(server) {
  const ended = once(server, 'exit')
  server.kill()
  await ended
}

async function questions() {
  // The same chance each time, so that two days can be compared: mulberry32.
  let state = 1
  Math.random = () => { state = (state + 0x6d2b79f5) | 0; let t = Math.imul(state ^ (state >>> 15), 1 | state); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32 }
  const { kindsOf, pickFrom } = await import(home + '/app/load/crowd.js'), { server } = await start()
  const all = async (path) => { const list = []; for (let page = 1; ; page++) { const { data } = await json(`${path}&page=${page}`); list.push(...data); if (data.length < 250) return list } }
  const cards = await all('/v2/cards?select=id,name'), ja = await all('/ja/v2/cards?select=id')
  const kinds = kindsOf({ cards: cards.map((c) => c.id), names: [...new Set(cards.map((c) => c.name))], sets: (await json('/v2/sets?orderBy=-releaseDate')).data, jaCards: ja.map((c) => c.id), jaSets: (await json('/ja/v2/sets')).data })
  await stop(server)
  const make = Object.fromEntries([
    ...kinds.map(([, name, one]) => [name, one]),
    ['whole set', () => '/v2/cards?q=set.id:swsh1&pageSize=250'], ['version 1 card', () => '/v1/cards/base1-4'], ['version 1 search', () => '/v1/cards?name=charizard'],
    ['slow search', () => '/v2/cards?q=' + encodeURIComponent('attacks.text:*damage*counter* -flavorText:*the*')], ['usual mix', () => pickFrom(kinds)[2]()],
  ])
  writeFileSync(file, JSON.stringify(Object.entries(TIMES).map(([name, times]) => [name, Array.from({ length: times }, make[name])])))
}

async function measure() {
  const { server, firstAnswer } = await start(), list = JSON.parse(readFileSync(file, 'utf8')).map(([name, paths]) => [name, paths.slice(0, Math.ceil(paths.length * Number(share)))])
  const megabytes = (name) => Math.round(Number(new RegExp(`${name}:\\s+(\\d+)`).exec(readFileSync(`/proc/${server.pid}/status`, 'utf8'))[1]) / 1024)
  const work = () => readdirSync(`/proc/${server.pid}/task`).reduce((sum, thread) => sum + Number(readFileSync(`/proc/${server.pid}/task/${thread}/schedstat`, 'utf8').split(' ')[0]), 0)
  let nth = 0
  // Version 1 finds nothing for a filter it does not know, but leaves out what stands behind the point.
  const once = (path) => `${path}${path.includes('?') ? '&' : '?'}${path.startsWith('/v1') ? 'page=1.' : 'n='}${++nth}`
  const askAll = async (paths) => {
    const prints = [], addresses = paths.map(once), before = work()
    let next = 0, sent = 0, bad = 0
    await Promise.all(Array.from({ length: 8 }, async () => {
      while (next < addresses.length) {
        const at = next++, answer = await ask(addresses[at])
        prints[at] = createHash('sha256').update(answer.content).digest('base64')
        sent += answer.sent
        if (answer.status !== 200 && !(answer.status === 404 && paths[at].includes('/nothing-'))) bad++
      }
    }))
    return { workMs: +((work() - before) / 1e6 / paths.length).toFixed(3), kb: +(sent / 1024 / paths.length).toFixed(1), bad, print: createHash('sha256').update(prints.join()).digest('hex').slice(0, 12) }
  }
  const side = program === 'node' ? 'TypeScript' : 'Go'
  await pause(8000)
  const atRest = megabytes('VmRSS')
  for (const [, paths] of list) await askAll(paths)
  for (const [name, paths] of list) console.log(JSON.stringify({ side, name, ...(await askAll(paths)), load: loadavg()[0].toFixed(1) }))
  console.log(JSON.stringify({ side, memory: { 'first answer (ms)': firstAnswer, 'memory at rest (MB)': atRest, 'memory after use (MB)': megabytes('VmRSS'), 'most memory (MB)': megabytes('VmHWM') } }))
  await stop(server)
}

function table() {
  const rows = new Map(), prints = new Map(), add = (name, side, value) => { const row = rows.get(name) ?? { TypeScript: [], Go: [] }; row[side].push(value); rows.set(name, row) }
  let bad = 0
  for (const line of readFileSync(file, 'utf8').split('\n').filter((l) => l.startsWith('{'))) {
    const { side, name, workMs, memory, print, bad: wrong } = JSON.parse(line)
    if (memory) for (const [what, value] of Object.entries(memory)) add(what, side, value)
    else { add(`${name} (ms of work)`, side, workMs); prints.set(name, (prints.get(name) ?? new Set()).add(print)); bad += wrong }
  }
  const middle = (values) => { const v = values.toSorted((a, b) => a - b); return `${v[v.length >> 1]} (${v[0]}-${v.at(-1)})` }
  console.log('| | TypeScript | Go |\n|---|---|---|')
  for (const [name, { TypeScript, Go }] of rows) console.log(`| ${name} | ${middle(TypeScript)} | ${middle(Go)} |`)
  const other = [...prints].filter(([, seen]) => seen.size > 1).map(([name]) => name)
  console.log(`\nWrong answers: ${bad}. ${other.length ? `NOT THE SAME CONTENT, so these say nothing: ${other.join(', ')}` : 'The content was the same in all rounds and on both sides.'}`)
  if (bad || other.length) process.exitCode = 1
}

await { questions, measure, table }[what]()
agent.destroy()
