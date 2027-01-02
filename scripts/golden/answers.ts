/**
 * Writes what today's code answers at each address, for internal/api to compare with. The Go tests run it by themselves. Nothing of it is kept in git: the texts belong to others.
 * Usage: node scripts/golden/answers.ts    prints [method, address, status, headers, content] for each question
 * Far more questions, over HTTP: npm run compare
 */
import { METHODS } from 'node:http'
import { createApp } from '../../src/app.ts'
import { loadJapanese, loadStore } from '../../src/load.ts'

const LANGUAGES = ['/v2', '/ja/v2']
const LISTS = ['/types', '/subtypes', '/supertypes', '/rarities']
const IDS: Record<string, string[]> = { '/v2/cards/': ['base1-4', 'sv3-125', 'swsh12tg-TG01'], '/v2/sets/': ['base1', 'sv3'], '/ja/v2/cards/': ['SV3_ja-66'], '/ja/v2/sets/': ['SV3_ja'] }
const GOOD = ['', '?', '?pageSize=2', '?page=2&pageSize=3', '?page=99999&pageSize=250', '?pageSize=300&select=id', '?q=*&pageSize=1', '?q=%20*:*%20&pageSize=1', '?q=%EF%BB%BF*%EF%BB%BF&pageSize=1', '?q=&orderBy=&select=&page=&pageSize=&x=1&select=id', '?orderBy=-name&pageSize=3&select=id,name', '?q=name:nothingatall', '?pageSize=2&pageSize=5&Page=3']
const BAD = ['?q=(', '?q=name:mew%20OR', '?page=0', '?page=x', '?pageSize=-1', '?page=9007199254740992', `?orderBy=${'a,'.repeat(10)}a`]
const ELSEWHERE = ['/', '/v2', '/v2/', '/v3/cards', '/v2/nothing', '/v2/types/Fire', '/v2/cards/base1-4/prices', '/v2/cards/base1-4/x/y', '/v2/cards/a%2Fb', '/v2/cards%2Fbase1-4', '/v2/cards/%FF', '/v2/cards/100%', '/v2/cards/%7Bid%7D', '/v2/cards/*', '/ja', '/ja/cards', '/ja/v2', '/ja/v2/types/x', '/ja/v2/cards/SV3_ja-66/x', '/ja/v2/cards/base1-4', '/v2/cards/SV3_ja-66', '/health', '/health/', '/health?x=1', '/health/x', '/%76%32/cards/base1%2D4', '//x/v2/sets/base1', '/x/../v2/./sets//base1/', '/v2\\sets\\base1', '/V2/cards', '/v2/Cards', '/toString', '/v2/constructor', '/v2/cards/constructor']

const addresses = [...ELSEWHERE]
for (const language of LANGUAGES) {
  addresses.push(...LISTS.flatMap((list) => [language + list, `${language}${list}?q=x&select=id&page=0`]))
  for (const kind of ['/cards', '/sets']) {
    addresses.push(...[...GOOD, ...BAD].map((end) => language + kind + end))
    for (const id of IDS[`${language}${kind}/`]!) addresses.push(...['', '?select=id,name', '?select=nothing', '?page=0&q=('].map((end) => `${language}${kind}/${id}${end}`))
    addresses.push(`${language}${kind}/none`)
  }
}
delete process.env.VERSION
const app = createApp(await loadStore('original').then((store) => () => store), undefined, await loadJapanese())
async function write(method: string, address: string, headers: Record<string, string> = {}): Promise<void> {
  const answer = app(new Request(new URL(address, 'http://localhost'), { method, headers }))
  process.stdout.write(`${JSON.stringify([method, address, headers, answer.status, Object.fromEntries(answer.headers), await answer.text()])}\n`)
}
for (const address of addresses) await write('GET', address)
for (const address of ['/v2/cards/base1-4', '/v2/cards/%FF', '/nothing', '/health', '/']) {
  // No Request can be made with the other two: for TRACE the server sends a 400, and for CONNECT Node closes the connection.
  for (const method of METHODS) if (method !== 'TRACE' && method !== 'CONNECT' && method !== 'GET') await write(method, address)
  await write('OPTIONS', address, { 'Access-Control-Request-Headers': 'x-api-key, x-other' })
}
