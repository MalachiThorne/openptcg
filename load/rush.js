/**
 * One million people use the API within five minutes: 3,334 new ones every second, each with an address of their own.
 * The crowd grows for ten seconds before that, and those count too.
 * Start it with `npm run load`, which also starts a server. docs/standards.md says what has to pass and why.
 */
import http from 'k6/http'
import { check } from 'k6'
import { SharedArray } from 'k6/data'
import exec from 'k6/execution'
import { Trend } from 'k6/metrics'
import { kindsOf, pickFrom } from './crowd.js'

const API = __ENV.API || 'http://127.0.0.1:3000'
const USERS = Number(__ENV.USERS || 1000000)
const RATE = Math.ceil(USERS / 300)
/** "https": everybody makes a new encrypted connection. "cloudflare": everybody comes through a few that stay open. */
const THROUGH = __ENV.THROUGH || 'http'
/** From the first step of the connection to the last byte. What k6 calls the duration leaves the connection out, and with HTTPS that is most of the wait. */
const wait = new Trend('wait', true)
const SECONDS = Number(__ENV.SECONDS || 300), GROWING = 10
/** Every list is shared. A copy for each of the thousands of simulated people would fill the memory. */
const shared = (key) => new SharedArray(key, () => JSON.parse(open(__ENV.POOL || './pool.json'))[key])
const pool = { cards: shared('cards'), names: shared('names'), sets: shared('sets'), jaCards: shared('jaCards'), jaSets: shared('jaSets') }

const KINDS = kindsOf(pool)
/** To see what one kind costs: npm run load -- ONLY=card */
const ONLY = KINDS.find(([, name]) => name === __ENV.ONLY)
const pick = () => ONLY || pickFrom(KINDS)

/** With copies kept in front, load.ts worked out which requests are left: each as [name, address], and how many a second in each step. */
const left = __ENV.LEFT ? new SharedArray('left', () => JSON.parse(open(__ENV.LEFT)).requests) : undefined
const steps = __ENV.LEFT ? new SharedArray('steps', () => JSON.parse(open(__ENV.LEFT)).steps) : undefined
const stages = steps ? steps.map(({ rate, seconds }) => ({ target: rate, duration: `${seconds}s` })) : [{ target: RATE, duration: `${GROWING}s` }, { target: RATE, duration: `${SECONDS}s` }]
const EXPECTED = left ? left.length : RATE * (SECONDS + GROWING / 2)

export const options = {
  discardResponseBodies: true,
  noConnectionReuse: THROUGH === 'https',
  // The certificate was made for this test a moment ago, so nobody vouches for it.
  insecureSkipTLSVerify: THROUGH !== 'http',
  summaryTrendStats: ['med', 'p(95)', 'p(99)', 'p(99.9)', 'max'],
  scenarios: { rush: { executor: 'ramping-arrival-rate', startRate: 0, timeUnit: '1s', stages, preAllocatedVUs: THROUGH === 'cloudflare' ? 200 : 300, maxVUs: THROUGH === 'cloudflare' ? 500 : 2500, gracefulStop: '10s' } },
  thresholds: Object.assign({
    wait: ['p(95)<100', 'p(99)<250'],
    checks: ['rate>0.999'],
    // A request k6 could not even start, because the earlier ones took too long.
    dropped_iterations: [`count<${Math.max(1, EXPECTED * 0.001)}`],
  }, Object.fromEntries(KINDS.map(([, name]) => [`wait{kind:${name}}`, ['p(99)<250']]))),
}

export default function () {
  const [, name, make] = left ? [] : pick()
  const [kind, address] = left ? left[exec.scenario.iterationInTest % left.length] : [name, make()]
  const visitor = `10.${Math.floor(Math.random() * 256)}.${Math.floor(Math.random() * 256)}.${Math.floor(Math.random() * 256)}`
  // Every request comes from this computer, so the web server has to believe another address, which it only does for Cloudflare.
  const headers = Object.assign({ 'Accept-Encoding': 'gzip' }, THROUGH === 'http' ? { 'X-Visitor': visitor } : { 'CF-Connecting-IP': visitor, 'X-Cloudflare-Key': __ENV.KEY }, THROUGH === 'cloudflare' ? { 'CDN-Loop': 'cloudflare' } : {})
  const answer = http.get(API + address, { headers, tags: { kind, name: kind }, timeout: '10s' })
  const { blocked, connecting, tls_handshaking, duration } = answer.timings
  wait.add(blocked + connecting + tls_handshaking + duration, { kind })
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
    `${reqs.count} requests, ${reqs.rate.toFixed(0)} a second on average (${left ? `what is left of ${USERS} people` : `${RATE} at full rush`}); wrong or no answer ${checks.fails}; never started ${dropped ? dropped.count : 0}; received ${(of('data_received').rate / 1e6).toFixed(1)} MB a second`,
    'ms              med      p95      p99    p99.9      max', row('all', of('wait')),
    ...KINDS.map(([, name]) => row(name, of(`wait{kind:${name}}`))),
    failed.length ? `FAILED: ${failed.join('; ')}` : 'PASSED',
  ].filter(Boolean)
  return { stdout: lines.join('\n') + '\n', [__ENV.OUT || 'last.json']: JSON.stringify(data) }
}
