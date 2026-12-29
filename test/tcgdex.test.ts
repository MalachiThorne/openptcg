import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parseSource } from '../scripts/tcgdex.ts'

test('TCGdex files are read as data', () => {
  assert.deepEqual(parseSource('import Set from "../x"\nconst card: Card = { set: Set, name: { en: "M" + "ew" }, hp: 60, types: ["Psychic"], ok: true, low: -1 }\nexport default card', 'a.ts'), { name: { en: 'Mew' }, hp: 60, types: ['Psychic'], ok: true, low: -1 })
})

test('TCGdex files are never run', () => {
  for (const value of ['process.exit(1)', '(() => 1)()', '[].constructor', '`${process.env.HOME}`', '{ get a() { return 1 } }', '{ ["a"]: 1 }', '{ ...globalThis }']) {
    assert.throws(() => parseSource(`const card = { name: ${value} }`, 'a.ts'), /a\.ts: expected plain data/, value)
  }
})
