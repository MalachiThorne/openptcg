/**
 * Compares one answer with docs/openapi.yaml. The address, its parameters, the status, the headers and every field must be described there.
 * Used for every answer the tests receive, so nobody has to ask for it.
 */
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { Ajv2020, type ValidateFunction } from 'ajv/dist/2020.js'
import { parse } from 'yaml'

export type Asked = { method: string; path: string; headers: Headers }
export type Answered = { status: number; headers: Headers; text: string }
/** What a test asks for on purpose although the description does not have it. */
export type Undescribed = 'address' | 'parameter'

type Schema = { $ref?: string; type?: string | string[]; enum?: unknown[]; minimum?: number; maximum?: number; properties?: Record<string, Schema>; required?: string[]; items?: Schema; additionalProperties?: Schema | boolean; unevaluatedProperties?: boolean; allOf?: Schema[]; anyOf?: Schema[] }
type Ref = { $ref?: string }
type Parameter = { name: string; in: 'query' | 'path'; required?: boolean; schema: Schema; example?: string | number }
type Header = { required?: boolean; schema: Schema }
export type Example = { summary: string; 'x-changes'?: boolean; value: unknown }
type Media = { schema: Schema; examples?: Record<string, Example> }
type Described = { headers?: Record<string, Ref & Header>; content?: { 'application/json': Media } }
export type Operation = { parameters?: (Ref & Parameter)[]; responses: Record<string, Ref & Described> }
type Api = { paths: Record<string, { get: Operation }>; components: { schemas: Record<string, Schema> } }

export const api = parse(await readFile(new URL('../docs/openapi.yaml', import.meta.url), 'utf8')) as Api
/** What "$ref" points to. */
export function resolved<T extends object>(item: T & Ref): T {
  if (item.$ref === undefined) return item
  return item.$ref.slice(2).split('/').reduce<unknown>((at, key) => (at as Record<string, unknown>)[key.replaceAll('~1', '/')], api) as T
}

/** Goes through a schema and everything inside it. */
function each(schema: Schema, change: (schema: Schema) => void): void {
  change(schema)
  // Not simply everything inside: a card has a field called "type", which is not the type of a schema.
  const { properties = {}, items, additionalProperties: others, allOf = [], anyOf = [] } = schema
  for (const inner of [...Object.values(properties), ...allOf, ...anyOf, items, others]) if (inner && typeof inner === 'object') each(inner, change)
}
/** Refuses fields that are not described. */
const close = (schema: Schema) => { if (schema.type?.includes('object') && schema.properties && schema.additionalProperties === undefined) schema.additionalProperties = false }

/** "Page" is only half of an answer, so it stays open and the whole answer is closed instead. */
const HALF = 'Page'
/** With `select`, any field of a card or set may be missing, but there is still no other. */
function prepare(select: boolean): { ajv: Ajv2020; whole: (schema: Schema) => Schema } {
  const components = structuredClone(api.components)
  for (const [name, schema] of Object.entries(components.schemas)) {
    if (name === HALF) continue
    each(schema, close)
    if (select) each(schema, (inner) => { delete inner.required })
  }
  const ajv = new Ajv2020({ strict: false })
  ajv.addSchema({ $id: 'api', components })
  const whole = (described: Schema) => {
    const schema = structuredClone(described)
    each(schema, (inner) => { if (inner.anyOf) inner.anyOf = inner.anyOf.filter(({ $ref }) => !$ref?.endsWith('/SelectedFields')) })
    if (schema.allOf) schema.unevaluatedProperties = false
    else each(schema, close)
    each(schema, (inner) => { if (inner.$ref?.startsWith('#')) inner.$ref = 'api' + inner.$ref })
    return schema
  }
  return { ajv, whole }
}
const all = prepare(false), some = prepare(true)
const validators = new Map<string, ValidateFunction>()
function validatorOf(key: string, schema: Schema, select: boolean): ValidateFunction {
  const name = `${key} ${select}`
  let validate = validators.get(name)
  if (!validate) { const { ajv, whole } = select ? some : all; validators.set(name, (validate = ajv.compile(whole(schema)))) }
  return validate
}

const patterns = Object.keys(api.paths).map((path) => ({ path, pattern: new RegExp(`^${path.replace(/\{\w+\}/g, '([^/]+)')}$`) }))
/** The described address a path belongs to, such as /v2/cards/{id}. A slash at the end makes no difference. */
export const describedAs = (pathname: string) => patterns.find(({ pattern }) => pattern.test(pathname.replace(/\/+$/, '')))?.path

/** Every described address. */
export const paths = Object.keys(api.paths)
/** An address written with the examples of its parameters, such as /v2/cards/sv3-125. */
export const exampleOf = (path: string) => path.replace(/\{(\w+)\}/g, (_, name: string) => {
  const example = api.paths[path]!.get.parameters?.map((parameter) => resolved(parameter)).find((parameter) => parameter.name === name)?.example
  assert.ok(example !== undefined, `${path}: the parameter ${name} has no example`)
  return encodeURIComponent(example)
})

/** Whether a value written in an address or a header is what the schema says. */
const fits = (text: string, { type, enum: allowed, minimum, maximum }: Schema) =>
  (type !== 'integer' || (/^\d+$/.test(text) && Number(text) >= (minimum ?? 0) && Number(text) <= (maximum ?? Infinity))) && (!allowed || allowed.includes(text))

/** Headers of HTTP itself, which no description lists. */
const PLUMBING = new Set(['connection', 'content-encoding', 'content-length', 'content-type', 'date', 'keep-alive', 'transfer-encoding'])
/** What the web server or network in front of a public server adds. Never seen from a server started by the tests. */
const ADDED_IN_FRONT = /^(server|via|alt-svc|age|nel|report-to|reporting-endpoints|server-timing|strict-transport-security|priority|cf-.+)$/

/** Fails with the difference when an answer is not as described. */
export function checkContract(asked: Asked, answer: Answered, { undescribed, inFront = false }: { undescribed?: Undescribed; inFront?: boolean } = {}): void {
  const url = new URL(asked.path, 'http://localhost'), where = `${asked.method} ${asked.path.slice(0, 200)} (${answer.status})`
  // Described in one sentence for all addresses, because OpenAPI would need it at each of them.
  if (asked.method !== 'GET' && asked.method !== 'HEAD') return
  const path = describedAs(url.pathname)
  if (undescribed === 'address') return assert.equal(path, undefined, `${where}: this address is described as ${path}`)
  assert.ok(path, `${where}: docs/openapi.yaml does not describe this address`)
  const operation = api.paths[path]!.get

  const parameters = new Map((operation.parameters ?? []).map((parameter) => resolved(parameter)).filter((parameter) => parameter.in === 'query').map((parameter) => [parameter.name, parameter]))
  const unknown = [...url.searchParams.keys()].filter((name) => !parameters.has(name))
  if (undescribed === 'parameter') assert.ok(unknown.length > 0, `${where}: every parameter is described`)
  else assert.deepEqual(unknown, [], `${where}: docs/openapi.yaml does not describe these parameters`)
  // The address is too long to be read, so what is in it does not matter.
  if (answer.status < 400) for (const [name, value] of url.searchParams) {
    const parameter = parameters.get(name)
    if (parameter && value && parameter.schema.type === 'integer' && parameter.schema.minimum !== undefined) assert.ok(fits(value, parameter.schema), `${where}: "${name}" may not be ${value}, but that was answered`)
  }

  const described = operation.responses[answer.status]
  assert.ok(described, `${where}: docs/openapi.yaml does not describe this status`)
  const { headers = {}, content } = resolved(described)
  const names = new Set<string>()
  for (const [name, reference] of Object.entries(headers)) {
    const header = resolved(reference), value = answer.headers.get(name)
    names.add(name.toLowerCase())
    if (value === null) assert.ok(!header.required, `${where}: the header ${name} is missing`)
    else assert.ok(fits(value, header.schema), `${where}: the header ${name} may not be "${value}"`)
  }
  for (const name of answer.headers.keys()) assert.ok(names.has(name) || PLUMBING.has(name) || (inFront && ADDED_IN_FRONT.test(name)), `${where}: docs/openapi.yaml does not describe the header ${name}`)

  if (asked.method === 'HEAD') return
  if (!content) return assert.equal(answer.text, '', `${where}: no content is described`)
  const select = (url.searchParams.get('select') ?? '').split(',').some((field) => field.trim())
  const validate = validatorOf(`${path} ${answer.status}`, content['application/json'].schema, select)
  if (validate(JSON.parse(answer.text))) return
  const [error] = validate.errors!
  assert.fail(`${where}: ${error!.instancePath || 'the answer'} ${error!.message} ${JSON.stringify(error!.params)}`)
}
