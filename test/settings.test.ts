/** Settings and headers that cannot be understood. */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { acceptsGzip } from '../src/http.ts'
import { addressSetting, choiceSetting, numberSetting, secretSetting } from '../src/settings.ts'

test('a mistyped limit stops the server from starting', () => {
  for (const text of ['60/min', '1s', '-1', 'NaN']) assert.throws(() => numberSetting('RATE_LIMIT', 0, { RATE_LIMIT: text }), /RATE_LIMIT must be a whole number/)
  assert.equal(numberSetting('RATE_LIMIT', 7, { RATE_LIMIT: '' }), 7)
  assert.equal(numberSetting('RATE_LIMIT', 7, { RATE_LIMIT: '60' }), 60)
})

test('a mistyped choice or address stops the server from starting', () => {
  const prices = (text?: string) => choiceSetting('PRICES', ['on', 'off'], 'on', { PRICES: text })
  assert.deepEqual([undefined, '', 'off', 'Off', ' OFF '].map(prices), ['on', 'on', 'off', 'off', 'off'])
  assert.throws(() => prices('no'), /PRICES must be "on" or "off", not "no"/)
  const address = (text?: string) => addressSetting('PUBLIC_URL', 'http://localhost:3000', { PUBLIC_URL: text })
  assert.deepEqual([undefined, '', 'https://cards.example/', 'http://10.0.0.5:3000/cards'].map(address), ['http://localhost:3000', 'http://localhost:3000', 'https://cards.example', 'http://10.0.0.5:3000/cards'])
  for (const text of ['cards.example', 'cards.example:3000', 'localhost:3000', 'ftp://cards.example', 'https://']) assert.throws(() => address(text), /PUBLIC_URL must be a full web address, such as https:\/\/api.example.com, not/, text)
})

test('gzip is only used when the client accepts it', () => {
  for (const header of ['gzip', 'gzip, deflate, br', 'deflate, GZIP;q=0.5', 'gzip; q=1.0', 'gzip;q=0.01']) assert.ok(acceptsGzip(header), header)
  const started = performance.now()
  acceptsGzip(`gzip${' '.repeat(15_000)}x`)
  assert.ok(performance.now() - started < 50, 'a long header must not hold up the server')
  for (const header of [undefined, '', 'br', 'gzip;q=0', 'deflate, gzip; q=0.000', 'notgzip']) assert.ok(!acceptsGzip(header), header)
})

test('a key that is easy to guess stops the server from starting', () => {
  assert.throws(() => secretSetting('SKIP_LIMIT_KEY', { SKIP_LIMIT_KEY: 'short' }), /at least 32 characters$/)
})
