// Two builds of the Go server against each other, for differences of a few percent: the processor time for an ordinary card, in nanoseconds over all threads.
// Both run at the same time on core 0, and are asked in turn, a quarter of a second each, so that whatever changes on the computer hits both. Started anew several times, because where a program lands in memory counts as well.
// Usage, in Linux, with the folder of cards (data/base.json in it): taskset -c 2-15 node pair.mjs <folder> <one program> <other program> [starts] [turns]
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { readFileSync, readdirSync } from 'node:fs'
import { Agent, get } from 'node:http'
import { buffer } from 'node:stream/consumers'
const [, , folder, one, other, starts = '4', turns = '40'] = process.argv, REQUESTS = 3000
/** What a browser sends for a page, and what Caddy adds. */
const headers = { 'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0', Accept: '*/*', 'Accept-Language': 'en-US,en;q=0.5', 'Accept-Encoding': 'gzip, deflate, br, zstd', Origin: 'https://app.example', Referer: 'https://app.example/', 'X-Forwarded-For': '203.0.113.7', 'X-Forwarded-Proto': 'https', 'X-Forwarded-Host': 'api.example' }
async function start(program, port) {
  const server = spawn('taskset', ['-c', '0', program], { cwd: folder, env: { ...process.env, PORT: port, PRICES: 'off', HISTORY: 'off', RATE_LIMIT: '0', MAX_VISITOR_MS: '0', ANSWER_MEMORY_MB: '0' }, stdio: 'ignore' }), agent = new Agent({ keepAlive: true, maxSockets: 8 })
  const ask = async (path) => { const [answer] = await once(get({ host: '127.0.0.1', port, path, agent, headers }), 'response'); await buffer(answer); return answer.statusCode }
  while (await ask('/health').then(() => false, () => true)) await new Promise((done) => setTimeout(done, 50))
  const time = () => readdirSync(`/proc/${server.pid}/task`).reduce((sum, thread) => sum + Number(readFileSync(`/proc/${server.pid}/task/${thread}/schedstat`, 'utf8').split(' ')[0]), 0)
  const turn = async () => {
    const before = time()
    let left = REQUESTS
    await Promise.all(Array.from({ length: 8 }, async () => { while (left-- > 0) if (await ask(`/v2/cards/base1-${1 + left % 102}`) !== 200) throw new Error('a wrong answer') }))
    return (time() - before) / REQUESTS / 1000
  }
  return { turn, stop: async () => { agent.destroy(); server.kill(); await once(server, 'exit') } }
}
const middle = (values) => values.toSorted((a, b) => a - b)[values.length >> 1], mean = (values) => values.reduce((a, b) => a + b, 0) / values.length
const all = [[], []], each = []
for (let nth = 0; nth < Number(starts); nth++) {
  const programs = nth % 2 ? [other, one] : [one, other], servers = [await start(programs[0], 3396), await start(programs[1], 3397)], own = [[], []]
  for (const { turn } of servers) for (let i = 0; i < 4; i++) await turn()
  for (let i = 0; i < Number(turns); i++) for (const k of i % 2 ? [1, 0] : [0, 1]) own[nth % 2 ? 1 - k : k].push(await servers[k].turn())
  for (const { stop } of servers) await stop()
  all[0].push(...own[0]); all[1].push(...own[1]); each.push((mean(own[1]) / mean(own[0]) - 1) * 100)
  console.log(`start ${nth + 1}: middle ${own.map((v) => middle(v).toFixed(2)).join(' and ')} µs, mean ${own.map((v) => mean(v).toFixed(2)).join(' and ')} µs, the other needs ${each.at(-1).toFixed(1)}% more`)
}
console.log(`all: middle ${all.map((v) => middle(v).toFixed(2)).join(' and ')} µs, mean ${all.map((v) => mean(v).toFixed(2)).join(' and ')} µs, the other needs ${((mean(all[1]) / mean(all[0]) - 1) * 100).toFixed(1)}% more (${Math.min(...each).toFixed(1)} to ${Math.max(...each).toFixed(1)})`)
process.exit()
