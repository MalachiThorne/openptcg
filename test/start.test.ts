/** Starts a copy of the project the way `npm start` does, with a tiny card download served from here. */
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { readFile } from 'node:fs/promises'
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
