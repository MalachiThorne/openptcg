/**
 * One million people use the API within five minutes: 3,334 new ones every second, each with an address of their own.
 * The crowd grows for ten seconds before that, and those count too.
 * Start it with `npm run load`, which also starts a server. docs/standards.md says what has to pass and why.
 */
import http from 'k6/http'
import { check } from 'k6'
import { SharedArray } from 'k6/data'

const API = __ENV.API || 'http://127.0.0.1:3000'
const USERS = Number(__ENV.USERS || 1000000)
const RATE = Math.ceil(USERS / 300)
const SECONDS = Number(__ENV.SECONDS || 300), GROWING = 10
/** Every list is shared. A copy for each of the thousands of simulated people would fill the memory. */
const shared = (key) => new SharedArray(key, () => JSON.parse(open(__ENV.POOL || './pool.json'))[key])
const pool = { cards: shared('cards'), names: shared('names'), sets: shared('sets'), jaCards: shared('jaCards'), jaSets: shared('jaSets') }

/** A few things are asked for very often and most things rarely, as with every popular site (Zipf). */
const popular = (list) => list[Math.min(list.length, Math.floor(Math.pow(list.length + 1, Math.random()))) - 1]
const any = (list) => list[Math.floor(Math.random() * list.length)]
const exact = (field, value) => encodeURIComponent(`!${field}:"${value.replace(/(["\\])/g, '\\$1')}"`)
const BRIEF = 'select=' + encodeURIComponent('id,name,number,supertype,types,rarity,images.small,set.id,set.name,set.printedTotal,tcgplayer,cardmarket')
const TYPES = ['Colorless', 'Darkness', 'Dragon', 'Fairy', 'Fighting', 'Fire', 'Grass', 'Lightning', 'Metal', 'Psychic', 'Water']

/** [share of all requests, name, address] */
const KINDS = [
  [45, 'card', () => `/v2/cards/${encodeURIComponent(popular(pool.cards))}`],
  [14, 'name', () => `/v2/cards?q=${exact('name', popular(pool.names))}&orderBy=-set.releaseDate%2Cnumber&pageSize=250&${BRIEF}`],
  [6, 'word', () => `/v2/cards?q=${encodeURIComponent('name:' + (popular(pool.names).match(/[A-Za-z]{3,}/) || ['mew'])[0])}&pageSize=36&${BRIEF}`],
  [12, 'set', () => `/v2/cards?q=${exact('set.id', popular(pool.sets).id)}&orderBy=number&pageSize=250&page=1&${BRIEF}`],
  [6, 'sets', () => '/v2/sets?orderBy=-releaseDate'],
  [5, 'page', () => `/v2/cards?page=${1 + Math.floor(Math.random() * Math.ceil(pool.cards.length / 250))}&pageSize=250`],
  [3, 'list', () => any(['/v2/types', '/v2/rarities', '/v2/subtypes', '/v2/supertypes'])],
  // Practically never the same twice, so nothing can be kept ready for it.
  [4, 'rare', () => `/v2/cards?q=${encodeURIComponent(`types:${any(TYPES)} hp:[${10 * Math.ceil(Math.random() * 20)} TO *] nationalPokedexNumbers:[${Math.ceil(Math.random() * 900)} TO *]`)}&orderBy=-tcgplayer.prices.holofoil.market&pageSize=36&${BRIEF}`],
  [4, 'japanese', () => (Math.random() < 0.6 ? `/ja/v2/cards/${encodeURIComponent(popular(pool.jaCards))}` : `/ja/v2/cards?q=${exact('set.id', popular(pool.jaSets).id)}&orderBy=number&pageSize=250&${BRIEF}`)],
  [1, 'missing', () => `/v2/cards/nothing-${Math.floor(Math.random() * 1e9)}`],
]
/** To see what one kind costs: npm run load -- ONLY=card */
const ONLY = KINDS.find(([, name]) => name === __ENV.ONLY)
function pick() {
  if (ONLY) return ONLY
  let left = Math.random() * 100
  for (const kind of KINDS) if ((left -= kind[0]) < 0) return kind
  return KINDS[0]
}

export const options = {
  discardResponseBodies: true,
  summaryTrendStats: ['med', 'p(95)', 'p(99)', 'p(99.9)', 'max'],
  scenarios: { rush: { executor: 'ramping-arrival-rate', startRate: 0, timeUnit: '1s', stages: [{ target: RATE, duration: `${GROWING}s` }, { target: RATE, duration: `${SECONDS}s` }], preAllocatedVUs: 300, maxVUs: 2500, gracefulStop: '10s' } },
  thresholds: Object.assign({
    http_req_duration: ['p(95)<100', 'p(99)<250'],
    checks: ['rate>0.999'],
    // A request k6 could not even start, because the earlier ones took too long.
    dropped_iterations: [`count<${Math.max(1, RATE * (SECONDS + GROWING / 2) * 0.001)}`],
  }, Object.fromEntries(KINDS.map(([, name]) => [`http_req_duration{kind:${name}}`, ['p(99)<250']]))),
}

export default function () {
  const [, kind, address] = pick()
  const headers = { 'Accept-Encoding': 'gzip', 'X-Visitor': `10.${Math.floor(Math.random() * 256)}.${Math.floor(Math.random() * 256)}.${Math.floor(Math.random() * 256)}` }
  const answer = http.get(API + address(), { headers, tags: { kind, name: kind }, timeout: '10s' })
  const wanted = kind === 'missing' ? 404 : 200
  const right = check(answer, { 'the right answer': (a) => a.status === wanted && Number(a.headers['Content-Length']) > 20 })
  if (!right) console.warn(`wrong: ${kind} ${answer.status} ${answer.error} ${answer.url}`)
}

export function handleSummary(data) {
  const of = (name) => data.metrics[name] && data.metrics[name].values
  const ms = (v) => (v === undefined ? '-' : v.toFixed(1)).padStart(9)
  const row = (name, v) => v && `${name.padEnd(10)}${ms(v.med)}${ms(v['p(95)'])}${ms(v['p(99)'])}${ms(v['p(99.9)'])}${ms(v.max)}`
  const failed = Object.entries(data.metrics).flatMap(([name, m]) => Object.entries(m.thresholds || {}).filter(([, t]) => !t.ok).map(([rule]) => `${name} ${rule}`))
  const reqs = of('http_reqs'), checks = of('checks'), dropped = of('dropped_iterations')
  const lines = [
    `${reqs.count} requests, ${reqs.rate.toFixed(0)} a second on average (${RATE} at full rush); wrong or no answer ${checks.fails}; never started ${dropped ? dropped.count : 0}; received ${(of('data_received').rate / 1e6).toFixed(1)} MB a second`,
    'ms              med      p95      p99    p99.9      max', row('all', of('http_req_duration')),
    ...KINDS.map(([, name]) => row(name, of(`http_req_duration{kind:${name}}`))),
    failed.length ? `FAILED: ${failed.join('; ')}` : 'PASSED',
  ].filter(Boolean)
  return { stdout: lines.join('\n') + '\n', [__ENV.OUT || 'last.json']: JSON.stringify(data) }
}
