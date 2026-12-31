/** Every answer has the shape docs/openapi.yaml promises. Fields the description leaves out fail too, so it cannot fall behind. */
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { Ajv2020 } from 'ajv/dist/2020.js'
import { parse } from 'yaml'
import { everything, get, json } from './client.ts'

const api = parse(await readFile(new URL('../docs/openapi.yaml', import.meta.url), 'utf8'))

/** Refuses fields that are not described. "Page" is only half of an answer and "SelectedFields" is open on purpose. */
function close(schema: any): void {
  if (!schema || typeof schema !== 'object') return
  if (schema.type === 'object' && schema.properties && schema.additionalProperties === undefined) schema.additionalProperties = false
  for (const inner of Object.values(schema)) close(inner)
}
for (const [name, schema] of Object.entries(api.components.schemas)) if (name !== 'Page') close(schema)
const ajv = new Ajv2020({ strict: false })
ajv.addSchema({ $id: 'api', components: api.components })
const validators = new Map(Object.keys(api.components.schemas).map((name) => [name, ajv.compile({ $ref: `api#/components/schemas/${name}` })]))
function check(name: string, value: any, where: string): void {
  const validate = validators.get(name)!
  assert.ok(validate(value), `${where} is not a ${name}: ${ajv.errorsText(validate.errors)} ${JSON.stringify(validate.errors?.[0]?.params)}`)
}

const cards = await everything('/v2/cards'), sets = await everything('/v2/sets')

test('every card is as described', () => { for (const card of cards) check('Card', card, card.id) })
test('every set is as described', () => { for (const set of sets) check('CardSet', set, set.id) })

const servesJapanese = Boolean((await json('/health')).japanese)
test('every Japanese card and set is as described, and in the sets it says', async (t) => {
  if (!servesJapanese) return t.skip('this server has no Japanese cards')
  const [japaneseCards, japaneseSets] = [await everything('/ja/v2/cards'), await everything('/ja/v2/sets')]
  assert.ok(japaneseCards.length > 11_000)
  for (const card of japaneseCards) check('JapaneseCard', card, card.id)
  for (const set of japaneseSets) {
    check('JapaneseSet', set, set.id)
    assert.equal(japaneseCards.filter((card) => card.set.id === set.id).length, set.total, set.id)
  }
  const known = new Set([...cards, ...sets].map((item) => item.id))
  assert.deepEqual([...japaneseCards, ...japaneseSets].filter((item) => known.has(item.id)), [], 'an app may keep both in one list')
})

/** One request for each address in the description. */
const EXAMPLES: Record<string, { path: string; check: (body: any) => void }> = {
  '/v2/cards': { path: '/v2/cards?pageSize=1', check: (body) => check('Page', body, 'a page of cards') },
  '/v2/sets': { path: '/v2/sets?pageSize=1', check: (body) => check('Page', body, 'a page of sets') },
  '/v2/cards/{id}': { path: '/v2/cards/base1-4', check: (body) => check('Card', body.data, 'base1-4') },
  '/v2/cards/{id}/prices': { path: '/v2/cards/sv3-125/prices', check: (body) => { check('PastPrices', body.data, 'past prices'); assert.ok(Object.keys(body.data.tcgplayer.prices).length > 0) } },
  '/v2/sets/{id}': { path: '/v2/sets/base1', check: (body) => check('CardSet', body.data, 'base1') },
  '/ja/v2/cards': { path: '/ja/v2/cards?pageSize=1', check: (body) => check('Page', body, 'a page of Japanese cards') },
  '/ja/v2/sets': { path: '/ja/v2/sets?pageSize=1', check: (body) => check('Page', body, 'a page of Japanese sets') },
  '/ja/v2/cards/{id}': { path: '/ja/v2/cards/SV3_ja-66', check: (body) => check('JapaneseCard', body.data, 'SV3_ja-66') },
  '/ja/v2/sets/{id}': { path: '/ja/v2/sets/SV3_ja', check: (body) => check('JapaneseSet', body.data, 'SV3_ja') },
  ...Object.fromEntries(['/v2', '/ja/v2'].flatMap((base) => ['types', 'subtypes', 'supertypes', 'rarities'].map((name) => [`${base}/${name}`, {
    path: `${base}/${name}`,
    check: (body: any) => { check('StringList', body, name); assert.ok(body.data.length > 0) },
  }]))),
}
for (const path of Object.keys(api.paths)) {
  test(`${path} answers as described`, async (t) => {
    if (path.endsWith('/prices') && !(await json('/health')).history) return t.skip('this server keeps no price history')
    if (path.startsWith('/ja/') && !servesJapanese) return t.skip('this server has no Japanese cards')
    const example = EXAMPLES[path]
    assert.ok(example, `${path} is in docs/openapi.yaml but has no example in this file`)
    example.check(await json(example.path))
  })
}

for (const [status, path] of [[400, '/v2/cards?q=name:('], [400, '/v2/cards?page=0'], [400, '/v2/sets?pageSize=x'], [404, '/v2/cards/none'], [404, '/v2/sets/none'], [404, '/v2/nothing']] as const) {
  test(`${path} is a ${status}`, async () => {
    const response = await get(path)
    assert.equal(response.status, status)
    const body = await response.json() as any
    check('Error', body, path)
    assert.equal(body.error.code, status)
  })
}
