/** The checks themselves: an answer that is not as described must fail, and so must a change that breaks apps. */
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { parse, stringify } from 'yaml'
import { checkContract, type Undescribed } from '../e2e/contract.ts'
import { checkRules } from '../e2e/rules.ts'
import { breakingChanges, unexplained } from '../scripts/contract.ts'
import { createApp } from '../src/app.ts'
import { buildStore } from '../src/store.ts'

const set = { id: 'a', name: 'A', series: 'Test', total: 1, legalities: {}, releaseDate: '2027/01/01', updatedAt: '', images: { symbol: 's', logo: 'l' } }
const app = createApp(() => buildStore([{ sets: [set], cards: { a: [{ id: 'a-1', name: 'Potion', supertype: 'Trainer', number: '1', images: { small: 's', large: 'l' } }] } }], {}))

type Change = { body?: (body: any) => void; headers?: Record<string, string | null>; status?: number; undescribed?: Undescribed; method?: string }
/** A right answer of the API, changed by hand, and what the checks say about it. */
async function verdict(check: 'contract' | 'rules', path: string, change: Change = {}): Promise<string> {
  const response = app(new Request(`http://x${path}`))
  const headers = new Headers({ ...Object.fromEntries(response.headers), vary: 'Accept-Encoding', ...(response.status === 200 && { etag: `W/"${'a'.repeat(27)}"` }) })
  for (const [name, value] of Object.entries(change.headers ?? {})) if (value === null) headers.delete(name); else headers.set(name, value)
  const body = await response.json()
  change.body?.(body)
  const asked = { method: change.method ?? 'GET', path, headers: new Headers() }, answer = { status: change.status ?? response.status, headers, text: JSON.stringify(body) }
  try { check === 'rules' ? checkRules(asked, answer) : checkContract(asked, answer, { undescribed: change.undescribed }); return 'fine' } catch (error) { return (error as Error).message }
}

test('an answer that is not as described is noticed', async () => {
  for (const [path, change, wanted] of [
    ['/v2/cards/a-1', {}, /^fine$/],
    ['/v2/cards?select=name,set.name', {}, /^fine$/],
    ['/v2/cards/none', {}, /^fine$/],
    ['/v2/cards/a-1', { body: ({ data }) => { data.price = 5 } }, /"price"/],
    ['/v2/cards/a-1', { body: ({ data }) => { data.set.colour = 'red' } }, /"colour"/],
    ['/v2/cards', { body: (body) => { body.data[0].price = 5 } }, /"price"/],
    ['/v2/cards', { body: (body) => { body.next = '/v2/cards?page=2' } }, /"next"/],
    ['/v2/cards', { body: (body) => { delete body.totalCount } }, /totalCount/],
    ['/v2/cards', { body: (body) => { body.page = null } }, /\/page must be integer/],
    ['/v2/cards/a-1', { body: ({ data }) => { delete data.name } }, /"name"/],
    ['/v2/cards/a-1', { body: ({ data }) => { data.hp = 60 } }, /\/hp must be string/],
    ['/v2/cards?select=name', { body: (body) => { body.data[0].nmae = 'x' } }, /"nmae"/],
    ['/v2/cards/none', { body: ({ error }) => { delete error.code } }, /"code"/],
    ['/v1/cards/a-1', { body: ({ card }) => { card.legalities = {} } }, /"legalities"/],
    ['/v2/cards/a-1', { headers: { 'x-powered-by': 'x' } }, /does not describe the header x-powered-by/],
    ['/v2/cards/a-1', { headers: { etag: null } }, /the header ETag is missing/],
    ['/v1/cards', { headers: { 'page-size': '1.5' } }, /Page-Size may not be "1\.5"/],
    ['/v2/types', { status: 400 }, /does not describe this status/],
    ['/v2/cards?colour=red', {}, /does not describe these parameters/],
    ['/v2/cards?colour=red', { undescribed: 'parameter' }, /^fine$/],
    ['/v2/cards?page=1', { undescribed: 'parameter' }, /every parameter is described/],
    ['/v2/nothing', {}, /does not describe this address/],
    ['/v2/nothing', { undescribed: 'address' }, /^fine$/],
    ['/v2/types', { undescribed: 'address' }, /is described as/],
    ['/v2/cards?page=0', { status: 200 }, /"page" may not be 0/],
  ] as [string, Change, RegExp][]) assert.match(await verdict('contract', path, change), wanted, `${path} ${change.body ?? JSON.stringify(change)}`)
})

test('an answer that breaks a rule for all answers is noticed', async () => {
  const LIMIT = { 'ratelimit-limit': '9', 'ratelimit-remaining': '1', 'ratelimit-reset': '60', 'access-control-expose-headers': 'RateLimit-Limit, RateLimit-Remaining, RateLimit-Reset' }
  for (const [path, change, wanted] of [
    ['/v2/types', {}, /^fine$/], ['/v1/cards', {}, /^fine$/], ['/v1/cards/none', {}, /^fine$/], ['/v2/types', { headers: LIMIT }, /^fine$/],
    ['/v2/types', { headers: { 'access-control-allow-origin': null } }, /access-control-allow-origin/],
    ['/v2/types', { headers: { 'content-type': 'text/html' } }, /content-type/],
    ['/v2/types', { headers: { 'x-content-type-options': null } }, /x-content-type-options/],
    ['/v2/types', { headers: { 'cache-control': 'public, max-age=86400' } }, /cache-control/],
    ['/v2/cards/none', { headers: { 'cache-control': 'public, max-age=300' } }, /cache-control/],
    ['/v2/types', { headers: { etag: null } }, /etag/],
    ['/v2/types', { headers: { 'content-encoding': 'gzip', vary: null } }, /vary/],
    ['/v2/cards/none', { body: ({ error }) => { error.code = 400 } }, /404/],
    ['/v2/cards/none', { body: ({ error }) => { error.message = '' } }, /says what is wrong/],
    ['/v2/types', { status: 500 }, /500/],
    ['/v2/types', { headers: { ...LIMIT, 'ratelimit-reset': null } }, /RateLimit/],
    ['/v2/types', { headers: { ...LIMIT, 'ratelimit-remaining': '10' } }, /RateLimit/],
    ['/v2/types', { headers: { ...LIMIT, 'access-control-expose-headers': 'RateLimit-Limit' } }, /web pages cannot read RateLimit-Remaining/],
    ['/health', { headers: { ...LIMIT, etag: null } }, /never limited/],
    ['/v2/types', { method: 'HEAD' }, /no content/],
  ] as [string, Change, RegExp][]) assert.match(await verdict('rules', path, change), wanted, `${path} ${change.body ?? JSON.stringify(change)}`)
})

const described = await readFile(new URL('../docs/openapi.yaml', import.meta.url), 'utf8')
const changed = (change: (api: any) => void) => { const api = structuredClone(parse(described)); change(api); return stringify(api, { aliasDuplicateObjects: false }) }
const noLonger = (schema: any, field: string) => { schema.required = schema.required.filter((name: string) => name !== field) }

const BREAKING: Record<string, (api: any) => void> = {
  'an address is gone': (api) => { delete api.paths['/v2/types'] },
  'an old address is gone': (api) => { delete api.paths['/v1/types'] },
  'an address has another name': (api) => { api.paths['/v2/kinds'] = api.paths['/v2/types']; delete api.paths['/v2/types'] },
  'a parameter has another name': (api) => { api.components.parameters.PageSize.name = 'size' },
  'a parameter is now required': (api) => { api.components.parameters.Query.required = true },
  'a new parameter is required': (api) => { api.paths['/v2/types'].get.parameters = [{ name: 'lang', in: 'query', required: true, schema: { type: 'string' } }] },
  'a value is refused': (api) => { api.components.parameters.Shop.schema.enum.pop() },
  'a default is another': (api) => { api.components.parameters.PageSize.schema.default = 100 },
  'a field is gone that not every card has': (api) => { delete api.components.schemas.CardSet.properties.ptcgoCode },
  'a field inside a list has another name': (api) => { const { properties } = api.components.schemas.Card.properties.attacks.items; properties.hits = properties.damage; delete properties.damage },
  'a field has another type': (api) => { api.components.schemas.Card.properties.hp.type = 'integer' },
  'a field can be null': (api) => { api.components.schemas.Card.properties.name.type = ['string', 'null'] },
  'a field is no longer guaranteed': (api) => { noLonger(api.components.schemas.Card, 'images') },
  'a page no longer says how many there are': (api) => { delete api.components.schemas.Page.properties.totalCount; noLonger(api.components.schemas.Page, 'totalCount') },
  'an error no longer has its number': (api) => { const { error } = api.components.schemas.Error.properties; delete error.properties.code; noLonger(error, 'code') },
  'a header is gone': (api) => { delete api.components.responses.TooManyRequests.headers['Retry-After'] },
  'a parameter is gone': (api) => { api.paths['/v2/cards'].get.parameters.pop() },
  'a number is refused that was fine': (api) => { api.components.parameters.Page.schema.minimum = 2 },
  'a field is gone that every card has': (api) => { for (const name of ['Card', 'JapaneseCard']) { delete api.components.schemas[name].properties.number; noLonger(api.components.schemas[name], 'number') } },
  'a price is gone': (api) => { delete api.components.schemas.TcgplayerPrice.properties.market; noLonger(api.components.schemas.TcgplayerPrice, 'market') },
  'a good answer is gone': (api) => { delete api.paths['/v2/types'].get.responses['200'] },
  'an unchanged answer is no longer a 304': (api) => { delete api.paths['/v2/cards'].get.responses['304'] },
}
const HARMLESS: Record<string, (api: any) => void> = {
  'nothing': () => {},
  'a new address': (api) => { api.paths['/v2/artists'] = api.paths['/v2/types'] },
  'a new field': (api) => { api.components.schemas.Card.properties.foil = { type: 'boolean' } },
  'a new parameter that may be left out': (api) => { api.paths['/v2/types'].get.parameters = [{ name: 'lang', in: 'query', schema: { type: 'string' } }] },
  'a field that is now always there': (api) => { api.components.schemas.CardSet.required.push('printedTotal') },
  'other words': (api) => { api.components.parameters.Query.description = 'Other words' },
}
test('a change that breaks apps is noticed, and any other is not', { concurrency: 4 }, async (t) => {
  await Promise.all([
    ...Object.entries(BREAKING).map(([name, change]) => t.test(name, async () => assert.notDeepEqual(await breakingChanges(described, changed(change)), []))),
    ...Object.entries(HARMLESS).map(([name, change]) => t.test(name, async () => assert.deepEqual(await breakingChanges(described, changed(change)), []))),
  ])
})

test('a break that is meant to be needs its line and a reason', async () => {
  const changes = await breakingChanges(described, changed(BREAKING['an address is gone']!))
  assert.equal(changes.length, 1)
  assert.match(changes[0]!, /^GET \/v2\/types: /)
  assert.deepEqual(unexplained(changes, ''), changes)
  for (const line of [changes[0], `${changes[0]} BECAUSE `, `${changes[0]} BECAUSE so`, `# ${changes[0]} BECAUSE nobody uses it any more`]) assert.deepEqual(unexplained(changes, line!), changes, line)
  assert.deepEqual(unexplained(changes, `# note\r\n${changes[0]} BECAUSE nobody uses it any more\r\n`), [])
})
