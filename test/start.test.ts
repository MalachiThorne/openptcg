/** Starts a copy of the project the way `npm start` does, with a tiny card download served from here. */
import assert from 'node:assert/strict'
import { execFile, spawn } from 'node:child_process'
import { readFile, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { promisify } from 'node:util'
import { copyProject } from './project.ts'

const CARD = { id: 'a-1', name: 'Potion', supertype: 'Trainer', number: '1', images: { small: 's', large: 'l' } }
const SET = { id: 'a', name: 'A', series: 'Test', total: 1, legalities: {}, releaseDate: '2027/01/01', updatedAt: '', images: { symbol: 's', logo: 'l' } }

/** Answers like a copy of the card repository. `answer` can replace what is sent for the set's cards. */
async function cardSource(t: TestContext, answer: () => unknown = () => [CARD]): Promise<string> {
  const server = createServer((request, response) => { response.end(JSON.stringify(request.url === '/sets/en.json' ? [SET] : answer())) }).listen(0)
  await new Promise((resolve) => server.once('listening', resolve))
  t.after(() => { server.closeAllConnections(); server.close() })
  return `http://localhost:${(server.address() as AddressInfo).port}`
}
const savedCards = async (project: string) => JSON.parse(await readFile(join(project, 'data/base.json'), 'utf8')) as { commit: string; cards: object }

test('an answer that is not a list of cards is asked for again, not saved', async (t) => {
  const project = await copyProject(t)
  let asked = 0
  const source = await cardSource(t, () => (++asked === 1 ? { message: 'Too busy' } : [CARD]))
  const run = await promisify(execFile)(process.execPath, ['scripts/fetch-data.ts'], { cwd: project, env: { ...process.env, DATA_SOURCE: source } })
  assert.match(run.stdout, /Saved 1 sets and 1 cards/)
  assert.deepEqual((await savedCards(project)).cards, { a: [CARD] })
})

/** What `npm start` prints until the server listens. The right version of the cards is called "new". */
async function npmStart(project: string, source: string): Promise<string> {
  const { scripts } = JSON.parse(await readFile(join(project, 'package.json'), 'utf8')) as { scripts: { start: string } }
  const child = spawn(process.execPath, scripts.start.split(' ').slice(1), { cwd: project, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, PORT: '0', PRICES: 'off', DATA_COMMIT: 'new', DATA_SOURCE: source } })
  const exited = new Promise((resolve) => child.once('exit', resolve))
  let log = ''
  const listening = new Promise<void>((resolve) => {
    const more = (chunk: Buffer) => { log += chunk; if (log.includes('on port')) resolve() }
    child.stdout.on('data', more)
    child.stderr.on('data', more)
  })
  await Promise.race([listening, exited])
  child.kill('SIGKILL')
  await exited
  return log
}

test('npm start replaces cards that belong to another version', async (t) => {
  const project = await copyProject(t, { commit: 'old', sets: [], cards: {} })
  assert.match(await npmStart(project, await cardSource(t)), /Serving 1 cards/)
  assert.equal((await savedCards(project)).commit, 'new')
})

test('a slip in the marks allowed in Standard stops the start, and the message names the file', async (t) => {
  const project = await copyProject(t, { commit: 'new', sets: [SET], cards: { a: [CARD] } })
  for (const text of ['{ "marks": ["H" "I"] }', '{ "marks": [] }', '{ "marks": ["h"] }', '{ "marks": "H" }', '{ "mark": ["H"] }', 'null']) {
    await writeFile(join(project, 'rules/standard.json'), text)
    const log = await npmStart(project, 'http://localhost:9')
    assert.match(log, /Error: rules\/standard\.json: /, text)
    assert.doesNotMatch(log, /on port/, text)
  }
})

test('npm start needs no network when the right cards are there', async (t) => {
  const project = await copyProject(t, { commit: 'new', sets: [SET], cards: { a: [CARD] } })
  const log = await npmStart(project, 'http://localhost:9')
  assert.match(log, /Serving 1 cards/)
  assert.doesNotMatch(log, /could not be downloaded/)
})
