/** How requests are counted, with a clock of its own. */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { addressOf, createLimiter } from '../src/limit.ts'

test('one visitor cannot collect unread answers from minute to minute', () => {
  let time = 0
  const limiter = createLimiter(2, 0, () => time)
  const ask = (ip: string) => { const wait = limiter.wait(ip); if (wait === 0) limiter.hold(ip); return wait }
  assert.deepEqual([ask('203.0.113.1'), ask('203.0.113.1')], [0, 0])
  time = 60_000
  assert.equal(ask('203.0.113.1'), 60)
  assert.equal(ask('203.0.113.2'), 0, 'others are still served')
  limiter.release('203.0.113.1')
  assert.equal(ask('203.0.113.1'), 0)
  assert.equal(ask('2001:db8:1:2::1'), 0)
  const many = createLimiter(1000, 0, () => time)
  for (let i = 0; i < 100; i++) { assert.equal(many.wait('203.0.113.1'), 0); many.hold('203.0.113.1') }
  assert.ok(many.wait('203.0.113.1') > 0)
})

test('no requests are left once the time is used up, and all are back after the minute', () => {
  let time = 0
  const limiter = createLimiter(5, 1000, () => time)
  const left = () => { const headers = limiter.headers('203.0.113.1'); return [headers['ratelimit-remaining'], headers['ratelimit-reset']] }
  limiter.wait('203.0.113.1')
  assert.deepEqual(left(), ['4', '60'])
  time = 20_500
  limiter.spend('203.0.113.1', 1000)
  assert.deepEqual(left(), ['0', '40'])
  time = 60_000
  assert.deepEqual(left(), ['5', '0'])
})

test('the request limit resets each minute and groups an IPv6 network', () => {
  let time = 0
  const { wait: limit } = createLimiter(1, 1000, () => time)
  assert.equal(limit('2001:db8:1:2::1'), 0)
  assert.equal(limit('2001:db8:1:2:aaaa::9'), 60)
  assert.equal(limit('2001:db8:1:3::1'), 0)
  time = 60_000
  assert.equal(limit('2001:db8:1:2::1'), 0)
})

test('the port that some proxies add is left out', () => {
  for (const [sent, address] of [['203.0.113.1:1000', '203.0.113.1'], ['203.0.113.1', '203.0.113.1'], ['[2001:db8::1]:443', '2001:db8::1'], ['[2001:db8::1]', '2001:db8::1'], ['2001:db8::1:443', '2001:db8::1:443'], ['::ffff:203.0.113.1', '::ffff:203.0.113.1']]) assert.equal(addressOf(sent!), address)
})
