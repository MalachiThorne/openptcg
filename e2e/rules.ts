/** What holds for every answer of the API, whatever was asked. Written once here, and checked for every answer the tests receive. */
import assert from 'node:assert/strict'
import type { Answered, Asked } from './contract.ts'

const GOOD = 'public, max-age=300', NEVER = 'no-store'
const LIMIT = ['RateLimit-Limit', 'RateLimit-Remaining', 'RateLimit-Reset']

/** `ours`: asked with SKIP_LIMIT_KEY, so that nothing is kept and nothing is limited. */
export function checkRules(asked: Asked, { status, headers, text }: Answered, { ours = false }: { ours?: boolean } = {}): void {
  const { pathname } = new URL(asked.path, 'http://localhost'), where = `${asked.method} ${asked.path.slice(0, 200)} (${status})`
  const is = (name: string, expected: string | null) => assert.equal(headers.get(name), expected, `${where}: ${name}`)
  const health = /^\/health\/*$/.test(pathname)

  // Web pages on any site may use every answer, errors included.
  is('access-control-allow-origin', '*')

  const empty = status === 204 || status === 302 || status === 304
  if (empty || asked.method === 'HEAD') assert.equal(text, '', `${where}: there should be no content`)
  if (!empty) {
    is('content-type', 'application/json; charset=utf-8')
    is('x-content-type-options', 'nosniff')
  }

  // Good answers may be kept for 5 minutes, errors never.
  if (status === 200 || status === 304) is('cache-control', health || ours ? NEVER : GOOD)
  if (status >= 400) is('cache-control', NEVER)
  if (status === 200 && !health) assert.match(headers.get('etag') ?? '', /^W\/"[\w-]{27}"$/, `${where}: etag`)
  if (status >= 400 || health) is('etag', null)
  if (headers.has('content-encoding')) assert.match(headers.get('vary') ?? '', /accept-encoding/i, `${where}: vary`)

  assert.ok([200, 204, 302, 304].includes(status) || (status >= 400 && status < 500), `${where}: ${text.slice(0, 300)}`)
  if (status >= 400 && asked.method !== 'HEAD') {
    const body = JSON.parse(text)
    // Version 1 always had its own "not found".
    if (status === 404 && /^\/+v1(\/|$)/.test(pathname) && 'status' in body) assert.deepEqual(body, { status: 404, error: 'Not Found' }, where)
    else {
      assert.deepEqual([Object.keys(body), Object.keys(body.error).sort(), body.error.code], [['error'], ['code', 'message'], status], where)
      assert.ok(body.error.message.length > 10, `${where}: an error says what is wrong`)
    }
  }

  // All three or none: an app that reads one needs the others.
  const limit = LIMIT.map((name) => headers.get(name)), exposed = (headers.get('access-control-expose-headers') ?? '').split(', ').filter(Boolean)
  const limited = limit[0] !== null
  for (const value of limit) assert.equal(value !== null, limited, `${where}: ${LIMIT} are ${limit}`)
  if (limited) {
    const [most, left, reset] = limit.map(Number)
    assert.ok(left! >= 0 && left! <= most! && reset! >= 0 && reset! <= 60, `${where}: ${LIMIT} are ${limit}`)
    assert.ok(!health && !ours && asked.method !== 'OPTIONS', `${where}: this is never limited`)
    assert.ok(!(asked.headers.has('cdn-loop') && headers.get('cache-control') === GOOD), `${where}: a copy for everybody must not say what one visitor has left`)
  }
  if (status === 429) {
    assert.equal(limit[1], '0', `${where}: refused with requests left`)
    const wait = Number(headers.get('retry-after'))
    assert.ok(wait >= 1 && wait <= 60, `${where}: retry-after is ${wait}`)
  }
  for (const name of [...LIMIT, 'Retry-After', 'Page-Size', 'Count', 'Total-Count']) if (headers.has(name)) assert.ok(exposed.includes(name), `${where}: web pages cannot read ${name}`)
}
