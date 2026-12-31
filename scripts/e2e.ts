/**
 * Runs the end-to-end tests in e2e/ against a real server, the way an app would use it.
 * Usage: npm run e2e                       starts a server here, with made-up prices so no shop is contacted
 *        npm run e2e -- https://my-server  tests a server that is already running. It only reads
 */
import { spawn } from 'node:child_process'
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
let address = process.argv[2]
let stop = async () => {}

if (!address) {
  const folder = await mkdtemp(join(tmpdir(), 'openptcg-e2e-'))
  const links = JSON.parse(await readFile(join(root, 'mapping/links.json'), 'utf8')) as Record<string, { cm?: number }>
  const server = spawn(process.execPath, ['--import', new URL('../test/fixtures/fake-shops.mjs', import.meta.url).href, 'src/server.ts'], {
    cwd: root, stdio: ['ignore', 'pipe', 'inherit'],
    env: { ...process.env, PORT: '0', PRICES: 'on', HISTORY: 'on', RATE_LIMIT: '0', MAX_VISITOR_MS: '0', PRICES_DIR: folder, FAKE_SHOPS: 'good', FAKE_CARDMARKET: JSON.stringify([{ idProduct: links['sv3-125']!.cm, avg: 7, low: 1, trend: 5 }]) },
  })
  const closed = new Promise((resolve) => server.once('exit', resolve))
  stop = async () => { server.kill(); await closed; await rm(folder, { recursive: true, force: true }) }
  address = await new Promise<string>((resolve, reject) => {
    let log = ''
    server.stdout.on('data', (chunk) => {
      log += chunk
      const port = /on port (\d+)/.exec(log)?.[1]
      if (port && log.includes('Prices updated')) resolve(`http://localhost:${port}`)
    })
    server.once('exit', (code) => reject(new Error(`The server stopped with code ${code}:\n${log}`)))
  })
}

const files = (await readdir(join(root, 'e2e'))).filter((name) => name.endsWith('.test.ts')).map((name) => `e2e/${name}`)
const tests = spawn(process.execPath, ['--test', ...files], { cwd: root, stdio: 'inherit', env: { ...process.env, E2E_URL: address } })
process.exitCode = await new Promise<number>((resolve) => tests.once('exit', (code) => resolve(code ?? 1)))
await stop()
