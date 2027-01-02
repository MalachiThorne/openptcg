// Each kind of request on one core: kept answers and fresh ones. Usage: node kinds.mjs <seconds per kind> [node, or another server such as ~/openptcg]
// Another server is started in the same folder. Both then run without prices, past prices and limits, and answers are not kept, so that only work that both can do is compared.
// Each address is then used once. Otherwise today's server makes one answer for all who ask for it at the same moment, which looks like less work.
// The last line is the memory: 8 seconds after the first answer, after all kinds, and the most there ever was.
// BENCH_HOME is the folder with app/, and ~/openptcg-goplan otherwise.
// The server has core 0 alone. The work per request is the server's own processor time, read from Linux.
import { spawn } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { Agent, get as httpGet } from 'node:http'
import { homedir, loadavg } from 'node:os'
const b = process.env.BENCH_HOME ?? homedir() + '/openptcg-goplan', other = process.argv[3], seconds = Number(process.argv[2] ?? 2), port = 3397
const { kindsOf } = await import(b + '/app/load/crowd.js')
const agent = new Agent({ keepAlive: true, maxSockets: 16 })
const ask = (path, zip = true) => new Promise((ok, no) => httpGet({ port, path, agent, headers: zip ? { 'Accept-Encoding': 'gzip' } : {} }, (r) => { let n = 0; r.on('data', (d) => (n += d.length)); r.on('end', () => ok([r.statusCode, n])) }).on('error', no))
const json = async (path) => (await fetch(`http://127.0.0.1:${port}${path}`)).json()
for (const memory of other ? ['0'] : ['0', '64']) {
  const server = spawn('taskset', ['-c', '0', ...(!other || other === 'node' ? [process.execPath, 'src/server.ts'] : [other])], { cwd: b + '/app', env: { ...process.env, PORT: port, PRICES: 'off', PRICES_DIR: b + '/prices', HISTORY: other ? 'off' : 'on', ...(other && { RATE_LIMIT: '0', MAX_VISITOR_MS: '0', MAX_SEARCH_MS: '10000' }), ANSWER_MEMORY_MB: memory }, stdio: 'ignore' })
  for (;;) { try { await json('/health'); break } catch { await new Promise((r) => setTimeout(r, 200)) } }
  const megabytes = (name) => Math.round(Number(new RegExp(`${name}:\\s+(\\d+)`).exec(readFileSync(`/proc/${server.pid}/status`, 'utf8'))[1]) / 1024)
  if (other) await new Promise((r) => setTimeout(r, 8000))
  const atRest = megabytes('VmRSS'), cards = [], ja = []
  for (let p = 1; p < 90; p++) { const { data } = await json(`/v2/cards?select=id,name&page=${p}`); cards.push(...data); if (data.length < 250) break }
  for (let p = 1; p < 50; p++) { const { data } = await json(`/ja/v2/cards?select=id&page=${p}`); ja.push(...data); if (data.length < 250) break }
  const pool = { cards: cards.map((c) => c.id), names: [...new Set(cards.map((c) => c.name))], sets: (await json('/v2/sets?orderBy=-releaseDate')).data, jaCards: ja.map((c) => c.id), jaSets: (await json('/ja/v2/sets')).data }
  let nth = 0
  const kinds = kindsOf(pool).map(([, name, make]) => [name, make])
  kinds.push(['whole set, all fields', () => '/v2/cards?q=set.id:swsh1&pageSize=250'], ...(other ? [] : [['past prices', () => '/v2/cards/base1-4/prices?days=90']]), ['version 1 card', () => '/v1/cards/base1-4'], ['version 1 search', () => '/v1/cards?name=charizard'], ['slow search', () => '/v2/cards?q=' + encodeURIComponent('attacks.text:*damage*counter* -flavorText:*the*')])
  if (other) for (const kind of kinds) { const make = kind[1]; kind[1] = () => { const path = make(); /* Version 1 finds nothing for a filter it does not know, but leaves out what stands behind the point. */ return `${path}${path.includes('?') ? '&' : '?'}${path.startsWith('/v1') ? 'page=1.' : 'n='}${nth++}` } }
  const work = () => { const f = readFileSync(`/proc/${server.pid}/stat`, 'utf8').replace(/^.*\) /s, '').split(' '); return (Number(f[11]) + Number(f[12])) / 100 }
  for (const [, make] of kinds) for (let i = 0; i < 20; i++) await ask(make())
  for (const [name, make] of kinds) {
    let n = 0, bytes = 0, bad = 0; const times = [], end = performance.now() + seconds * 1000, before = work(), started = performance.now()
    await Promise.all(Array.from({ length: 8 }, async () => { while (performance.now() < end) { const t = performance.now(), [status, size] = await ask(make()); times.push(performance.now() - t); n++; bytes += size; if (status !== 200 && status !== 404) bad++ } }))
    const took = (performance.now() - started) / 1000, used = work() - before; times.sort((a, b) => a - b)
    console.log(JSON.stringify({ kept: memory !== '0', name, perSecond: Math.round(n / took), workMs: +(used / n * 1000).toFixed(3), busy: Math.round(used / took * 100), kb: +(bytes / n / 1024).toFixed(1), p99: +times[Math.floor(times.length * 0.99)].toFixed(1), bad, load: loadavg()[0].toFixed(1) }))
  }
  if (other) console.log(JSON.stringify({ name: 'memory', atRest, after: megabytes('VmRSS'), most: megabytes('VmHWM') }))
  server.kill(); await new Promise((r) => server.once('exit', r))
}
process.exit()
