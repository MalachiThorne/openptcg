// Each kind of request to the TypeScript server on one core: kept answers and fresh ones. Usage: node kinds.mjs <seconds per kind>. For TypeScript beside Go: both.sh
// The server has core 0 alone. The work per request is the server's own processor time, read from Linux.
import { spawn } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { Agent, get as httpGet } from 'node:http'
import { homedir, loadavg } from 'node:os'
const b = homedir() + '/openptcg-goplan', seconds = Number(process.argv[2] ?? 2), port = 3397
const { kindsOf } = await import(b + '/app/load/crowd.js')
const agent = new Agent({ keepAlive: true, maxSockets: 16 })
const ask = (path, zip = true) => new Promise((ok, no) => httpGet({ port, path, agent, headers: zip ? { 'Accept-Encoding': 'gzip' } : {} }, (r) => { let n = 0; r.on('data', (d) => (n += d.length)); r.on('end', () => ok([r.statusCode, n])) }).on('error', no))
const json = async (path) => (await fetch(`http://127.0.0.1:${port}${path}`)).json()
for (const memory of ['0', '64']) {
  const server = spawn('taskset', ['-c', '0', process.execPath, 'src/server.ts'], { cwd: b + '/app', env: { ...process.env, PORT: port, PRICES: 'off', PRICES_DIR: b + '/prices', HISTORY: 'on', ANSWER_MEMORY_MB: memory }, stdio: 'ignore' })
  for (;;) { try { await json('/health'); break } catch { await new Promise((r) => setTimeout(r, 200)) } }
  const cards = [], ja = []
  for (let p = 1; p < 90; p++) { const { data } = await json(`/v2/cards?select=id,name&page=${p}`); cards.push(...data); if (data.length < 250) break }
  for (let p = 1; p < 50; p++) { const { data } = await json(`/ja/v2/cards?select=id&page=${p}`); ja.push(...data); if (data.length < 250) break }
  const pool = { cards: cards.map((c) => c.id), names: [...new Set(cards.map((c) => c.name))], sets: (await json('/v2/sets?orderBy=-releaseDate')).data, jaCards: ja.map((c) => c.id), jaSets: (await json('/ja/v2/sets')).data }
  const kinds = kindsOf(pool).map(([, name, make]) => [name, make])
  kinds.push(['whole set, all fields', () => '/v2/cards?q=set.id:swsh1&pageSize=250'], ['past prices', () => '/v2/cards/base1-4/prices?days=90'], ['version 1 card', () => '/v1/cards/base1-4'], ['version 1 search', () => '/v1/cards?name=charizard'], ['slow search', () => '/v2/cards?q=' + encodeURIComponent('attacks.text:*damage*counter* -flavorText:*the*')])
  const work = () => { const f = readFileSync(`/proc/${server.pid}/stat`, 'utf8').replace(/^.*\) /s, '').split(' '); return (Number(f[11]) + Number(f[12])) / 100 }
  for (const [, make] of kinds) for (let i = 0; i < 20; i++) await ask(make())
  for (const [name, make] of kinds) {
    let n = 0, bytes = 0, bad = 0; const times = [], end = performance.now() + seconds * 1000, before = work(), started = performance.now()
    await Promise.all(Array.from({ length: 8 }, async () => { while (performance.now() < end) { const t = performance.now(), [status, size] = await ask(make()); times.push(performance.now() - t); n++; bytes += size; if (status !== 200 && status !== 404) bad++ } }))
    const took = (performance.now() - started) / 1000, used = work() - before; times.sort((a, b) => a - b)
    console.log(JSON.stringify({ kept: memory !== '0', name, perSecond: Math.round(n / took), workMs: +(used / n * 1000).toFixed(3), busy: Math.round(used / took * 100), kb: +(bytes / n / 1024).toFixed(1), p99: +times[Math.floor(times.length * 0.99)].toFixed(1), bad, load: loadavg()[0].toFixed(1) }))
  }
  server.kill(); await new Promise((r) => server.once('exit', r))
}
process.exit()
