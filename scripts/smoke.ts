/**
 * Checks a running server from the outside, as an app would use it.
 * Usage: node scripts/smoke.ts <address> [version it should be running] [seconds to wait for it, 60 by default]
 */
import assert from 'node:assert/strict'

const [address, version, wait = '60'] = process.argv.slice(2)
if (!address) throw new Error('Usage: node scripts/smoke.ts <address> [version] [seconds]')
const get = (path: string, headers: Record<string, string> = {}) => fetch(address.replace(/\/$/, '') + path, { headers, signal: AbortSignal.timeout(15_000) })
const json = async (path: string) => (await get(path)).json() as Promise<any>

const deadline = Date.now() + Number(wait) * 1000
for (;;) {
  const health = await json('/health').catch((error: Error) => ({ error: error.message }))
  if (health.ok && (!version || health.version === version)) {
    assert.ok(health.cards > 21_000, `only ${health.cards} cards`)
    break
  }
  if (Date.now() > deadline) throw new Error(`Not ready after ${wait} seconds. /health says ${JSON.stringify(health)}`)
  await new Promise((resolve) => setTimeout(resolve, 2000))
}

const checks: Record<string, () => Promise<void>> = {
  'one card': async () => assert.equal((await json('/v2/cards/base1-4')).data.name, 'Charizard'),
  'a search': async () => assert.ok((await json('/v2/cards?q=name:charizard%20set.id:base1')).totalCount === 1),
  'sets': async () => assert.ok((await json('/v2/sets')).totalCount >= 190),
  'version 1': async () => assert.equal((await json('/v1/cards/base1-4')).card.name, 'Charizard'),
  'a Japanese card': async () => {
    if ((await json('/health')).japanese) assert.equal((await json('/ja/v2/cards/SV3_ja-66')).data.name, 'リザードンex')
  },
  'an unknown card': async () => assert.equal((await get('/v2/cards/none')).status, 404),
  'a broken search': async () => assert.equal((await get('/v2/cards?q=name:(')).status, 400),
  'use from a web page': async () => assert.equal((await get('/v2/types')).headers.get('access-control-allow-origin'), '*'),
  'an answer the app already has': async () => {
    const etag = (await get('/v2/types')).headers.get('etag')
    assert.ok(etag)
    assert.equal((await get('/v2/types', { 'If-None-Match': etag })).status, 304)
  },
}
let failed = 0
for (const [name, check] of Object.entries(checks)) {
  await check().then(() => console.log(`ok    ${name}`), (error: Error) => { failed++; console.log(`FAIL  ${name}: ${error.message.split('\n')[0]}`) })
}
if (failed) process.exit(1)
