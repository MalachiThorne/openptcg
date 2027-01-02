/** Starts the real server on a free port with its own data folder, for tests that talk to it over HTTP. Every answer is compared with docs/openapi.yaml and the rules for all answers. */
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { TestContext } from 'node:test'
import { fileURLToPath } from 'node:url'
import { checkContract, type Undescribed } from '../e2e/contract.ts'
import { checkRules } from '../e2e/rules.ts'
// @ts-expect-error The same file is loaded into the server, without types.
import { shopAnswer } from './fixtures/shops.mjs'

export const root = fileURLToPath(new URL('..', import.meta.url))
const fixture = (name: string) => new URL(`fixtures/${name}.mjs`, import.meta.url).href
export const today = new Date().toISOString().slice(0, 10).replaceAll('-', '/')
const links = JSON.parse(await readFile(join(root, 'mapping/links.json'), 'utf8')) as Record<string, { tp?: number; cm?: number }>
/** The card that the made-up shops have a price for. */
export const CARD = 'sv3-125'
const cardmarket = JSON.stringify([{ idProduct: links[CARD]!.cm, avg: 7, low: 1, trend: 5 }])
export const old = { low: 9, mid: 9, high: 9, market: 9, directLow: null }
/** A prices.json from an earlier day. */
export const saved = JSON.stringify({
  tcgplayer: { updatedAt: '2026/12/01', products: { [links[CARD]!.tp!]: { holofoil: old } } },
  cardmarket: { updatedAt: '2026/12/01', products: { [links[CARD]!.cm!]: { idProduct: links[CARD]!.cm, avg: 9, trend: 9 } } },
})

/** The command that starts another server, such as "./openptcg", to see whether it does what this one does. See docs/testing.md. */
const command = process.env.SERVER_COMMAND?.trim().split(/\s+/)
/** Why a test cannot be done with that server. These change something inside ours, such as its clock or its disk. */
export const insideNode = command !== undefined && 'only possible inside our own Node server'
export const cannotStop = command !== undefined && process.platform === 'win32' && 'Windows cannot ask another program to stop politely'

/** The made-up shops over HTTP, for a server that we cannot put them into. */
async function openShops(t: Pick<TestContext, 'after'>, folder: string, env: Record<string, string>): Promise<string> {
  const mode = env.FAKE_SHOPS
  const shops = createServer(async (asked, answer) => {
    while (env.FAKE_CLOSED === 'on' && !existsSync(join(folder, 'open'))) await new Promise((resolve) => setTimeout(resolve, 20))
    if (mode === 'down') { asked.socket.destroy(); return }
    const { status, text } = shopAnswer(asked.url!, mode, JSON.parse(env.FAKE_CARDMARKET ?? cardmarket)) as { status: number; text: string }
    const half = Buffer.from(text).subarray(0, text.length / 2)
    if (mode === 'broken off') { answer.writeHead(200, { 'Content-Length': text.length }).write(half, () => asked.socket.destroy()); return }
    answer.writeHead(status).end(mode === 'cut short' ? half : text)
  }).listen(0, '127.0.0.1')
  await new Promise((resolve) => shops.once('listening', resolve))
  t.after(() => { shops.closeAllConnections(); shops.close() })
  return `http://127.0.0.1:${(shops.address() as AddressInfo).port}`
}

/** The limit for a search counts time, and on a busy computer even a simple search can stand still for the usual second. Tests of the limit set their own, and '' is the usual one. */
export const PATIENT = '10000'

export type Ask = RequestInit & {
  /** What is asked for on purpose although docs/openapi.yaml does not have it. */
  undescribed?: Undescribed
  /** For an answer that is wrong on purpose, such as a 500. */
  unchecked?: boolean
}
/** What the server uses, after it has thrown away what it no longer needs. */
export type Usage = { memory: number; open: number }

/** `dir` continues with the files of an earlier server. */
export async function start(t: Pick<TestContext, 'after'>, env: Record<string, string>, savedPrices?: string, savedHistory?: string | Buffer, dir?: string) {
  const folder = dir ?? await mkdtemp(join(tmpdir(), 'openptcg-'))
  if (savedPrices !== undefined) await writeFile(join(folder, 'prices.json'), savedPrices)
  if (savedHistory !== undefined) await writeFile(join(folder, 'history.db'), savedHistory)
  const shops = command && env.FAKE_SHOPS ? await openShops(t, folder, env) : undefined
  const [program, ...args] = command ?? [process.execPath, '--expose-gc', '--import', fixture('fake-shops'), '--import', fixture('control'), 'src/server.ts']
  const child = spawn(program!, args, {
    cwd: root, stdio: command ? ['ignore', 'pipe', 'pipe'] : ['ignore', 'pipe', 'pipe', 'ipc'],
    env: { ...process.env, PORT: '0', PUBLIC_URL: 'https://cards.example', PRICES_DIR: folder, FAKE_CARDMARKET: cardmarket, MAX_SEARCH_MS: PATIENT, ...(shops && { TCGCSV_URL: shops, CARDMARKET_URL: `${shops}/price_guide.json` }), ...env },
  })
  let log = ''
  for (const stream of [child.stdout!, child.stderr!]) stream.on('data', (chunk) => { log += chunk })
  const exited = new Promise<number | null>((resolve) => child.on('exit', resolve))
  t.after(async () => { child.kill('SIGKILL'); await exited; await rm(folder, { recursive: true, force: true }) })
  const until = async (pattern: RegExp) => {
    for (let i = 0; i < 300; i++) {
      const found = pattern.exec(log)
      if (found) return found
      if (child.exitCode !== null) break
      await new Promise((resolve) => setTimeout(resolve, 50))
    }
    throw new Error(`No ${pattern} in the server log:\n${log}`)
  }
  const port = Number((await until(/on port (\d+)/))[1])
  const get = async (path: string, { undescribed, unchecked, ...init }: Ask = {}) => {
    const response = await fetch(`http://localhost:${port}${path}`, { redirect: 'manual', ...init })
    if (unchecked) return response
    const headers = new Headers(init.headers), asked = { method: init.method ?? 'GET', path, headers }
    const answer = { status: response.status, headers: response.headers, text: await response.clone().text() }
    checkRules(asked, answer, { ours: env.SKIP_LIMIT_KEY !== undefined && env.SKIP_LIMIT_KEY !== '' && headers.get('x-skip-limit-key') === env.SKIP_LIMIT_KEY })
    checkContract(asked, answer, { undescribed })
    return response
  }
  return {
    child, exited, log: () => log, port, until, get, dir: folder,
    card: async () => ((await (await get(`/v2/cards/${CARD}`)).json()) as any).data,
    /** What `docker stop` and Ctrl+C do. Windows cannot send this signal, so our own server gets it from inside. */
    stop: () => { if (command) child.kill('SIGTERM'); else child.send('stop') },
    usage: async (): Promise<Usage> => {
      if (!command) return new Promise((resolve) => { child.once('message', (usage) => resolve(usage as Usage)); child.send('usage') })
      const metrics = /Metrics on port (\d+)/.exec(log)?.[1]
      const text = metrics ? await (await fetch(`http://127.0.0.1:${metrics}/metrics`)).text() : ''
      // Only Linux says what another program has open.
      return { memory: Number(/^process_resident_memory_bytes (\S+)/m.exec(text)?.[1] ?? 0), open: await readdir(`/proc/${child.pid}/fd`).then((files) => files.length, () => 0) }
    },
  }
}
