/** docs/openapi.yaml tells the truth: its examples answer as written, and everything the API has looks as described. That each answer has the described fields is checked in client.ts. */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { everything, get, json } from './client.ts'
import { api, resolved, type Example } from './contract.ts'

const health = await json('/health')
/** Why this server cannot answer, if it cannot. */
const missing = (path: string) => path.endsWith('/{id}/prices') && !health.history ? 'this server keeps no price history' : path.startsWith('/ja/') && !health.japanese ? 'this server has no Japanese cards' : false

/** The same fields and kinds of values. What is null or empty on one side says nothing. Lists are compared by their first entry. */
function sameShape(one: unknown, other: unknown, at = 'the answer'): void {
  if (one == null || other == null) return
  assert.equal(typeof one, typeof other, at)
  if (Array.isArray(one) && Array.isArray(other)) { if (one.length && other.length) sameShape(one[0], other[0], `${at}[0]`); return }
  if (typeof one !== 'object' || typeof other !== 'object') return
  assert.deepEqual(Object.keys(one).sort(), Object.keys(other).sort(), at)
  for (const [key, value] of Object.entries(one)) sameShape(value, (other as Record<string, unknown>)[key], `${at}.${key}`)
}

const examples = new Map<string, { status: string; example: Example; skip: string | false }>()
for (const [path, { get: { responses } }] of Object.entries(api.paths)) for (const [status, response] of Object.entries(responses)) {
  const described = Object.values(resolved(response).content?.['application/json'].examples ?? {})
  if (status === '200') assert.ok(described.length > 0, `${path} has no example of a good answer`)
  for (const example of described) examples.set(example.summary, { status, example, skip: missing(path) })
}
for (const [summary, { status, example, skip }] of examples) {
  test(`example: ${summary}`, { skip }, async () => {
    assert.match(summary, /^GET \//, 'the summary of an example says what was asked')
    const response = await get(encodeURI(summary.slice(4))), body = await response.json()
    assert.equal(response.status, Number(status))
    if (example['x-changes']) sameShape(body, example.value)
    else assert.deepEqual(body, example.value)
  })
}

for (const [path, { get: { parameters = [] } }] of Object.entries(api.paths)) {
  const all = parameters.map((parameter) => resolved(parameter)).map((parameter) => ({ ...parameter, example: encodeURIComponent(String(parameter.example)) }))
  const address = path.replace(/\{(\w+)\}/g, (_, name: string) => all.find((parameter) => parameter.name === name)!.example)
  const asked = [address, ...all.filter((parameter) => parameter.in === 'query').map(({ name, example }) => `${address}?${name}=${example}`)]
  if (!all.length) continue
  test(`${path} takes each of its parameters as in the example`, { skip: missing(path) }, async () => {
    for (const parameter of all) assert.notEqual(parameter.example, 'undefined', `${parameter.name} has no example`)
    for (const one of asked) {
      const { status, headers } = await get(one)
      assert.ok(status === 200 || status === 302, `${status} from ${one}`)
      if (headers.has('total-count')) assert.ok(Number(headers.get('total-count')) > 0, `${one} finds nothing`)
    }
  })
}

test('every card and set there is looks as described', { concurrency: true }, async (t) => {
  await Promise.all(['/v2/cards', '/v2/sets', '/ja/v2/cards', '/ja/v2/sets'].map((path) => t.test(path, { skip: missing(path) }, async () => { assert.ok((await everything(path)).length >= 100) })))
  await Promise.all(['cards', 'sets'].map((name) => t.test(`/v1/${name}`, async () => {
    for (let page = 1, got = 1000; got === 1000; page++) got = (await json(`/v1/${name}?pageSize=1000&page=${page}`))[name].length
  })))
})

for (const [status, path] of [[400, '/v2/cards?q=name:('], [400, '/v2/cards?page=0'], [400, '/v2/sets?pageSize=x'], [404, '/v2/cards/none'], [404, '/v2/sets/none']] as const) {
  test(`${path} is a ${status}`, async () => { assert.equal((await get(path)).status, status) })
}
test('an address that does not exist is a 404', async () => { assert.equal((await get('/v2/nothing', { undescribed: 'address' })).status, 404) })
