/** The word lists only save time: every search must find the same cards, in the same order, as reading all of them. */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { loadJapanese, loadStore } from '../src/load.ts'
import { find, narrow } from '../src/lookup.ts'
import { compile, parseQuery } from '../src/query.ts'

const english = (await loadStore('original')).cardsByNumber
const japanese = (await loadJapanese()).cardsByNumber

const SEARCHES = [
  'name:charizard', 'name:"charizard ex"', 'name:charizard-ex', '!name:"Mr. Mime"', '!name:mew', 'name:"Farfetch’d"', 'name:pokemon', 'name:pokémon', 'name:char*', '!name:char*', 'name:"!"', 'name:nobody',
  'id:base1-4', 'id:base1-4 OR id:swsh4-25 OR id:nothing-1', '!set.id:sv3', '!set.id:"sv3"', 'set.id:sv3', 'set.id:swsh', 'set.name:"team rocket"', 'set.series:"sword & shield"',
  'types:fire', 'types:fire types:water', 'types:(fire OR water) subtypes:mega', '-types:fire name:mew', '-types:fire', 'types:fire OR hp:300', 'types:fire OR artist:arita', 'types:fire OR -name:mew',
  'hp:100', 'hp:[300 TO *] types:water', 'number:4', 'number:TG04', 'nationalPokedexNumbers:6', 'rarity:"rare holo" artist:"mitsuhiro arita"', 'attacks.name:"fire spin"', 'attacks.text:discard name:mew', 'abilities.name:*', 'set:base', 'nothing:x', 'NOT (name:mew OR name:mewtwo) set.id:base1', 'regulationMark:g subtypes:"stage 2"', 'set.releaseDate:[2020 TO 2021]', 'set.releaseDate:>=2024/03 hp:<90', 'nationalPokedexNumbers:[1 TO 9]', 'number:[1 TO 3] rarity:rare', 'convertedRetreatCost:0', 'hp:*', 'level:x', 'attacks:*',
]
const JAPANESE = ['name:ミュウツー', 'name:ロケット団のミュウツーex', 'name:リザードン', 'name:ハ', 'id:SV3_ja-6', 'set.name:黒炎の支配者', '!set.id:SV3_ja', 'types:炎', 'name:ピカチュウ OR name:ex']

for (const [language, items, searches] of [['English', english, SEARCHES], ['Japanese', japanese, JAPANESE]] as const) {
  test(`${language} searches find the same cards as reading all of them`, () => {
    for (const q of searches) {
      const query = parseQuery(q)
      assert.deepEqual(find(items, query).map(({ id }) => id), items.filter(compile(query)).map(({ id }) => id), q)
    }
  })
}

test('the usual searches read a small part of the cards', () => {
  for (const q of ['!name:"Charizard ex"', '!set.id:"sv3"', 'id:base1-4', 'name:charizard types:fire', 'hp:[300 TO *] name:mew', 'id:base1-4 OR id:swsh4-25']) {
    const tried = narrow(english, parseQuery(q)).length
    assert.ok(tried > 0 && tried < english.length / 20, `${q} reads ${tried} cards`)
  }
})

test('a search made to join many long lists costs no more than reading all cards', () => {
  const pair = '(types:fire OR types:water)'
  for (const q of [Array(900).fill('types:fire').join(' OR '), Array(450).fill(pair).join(' '), Array(450).fill(pair).join(' OR ')]) {
    const query = parseQuery(q)
    narrow(english, query)
    const started = performance.now()
    narrow(english, query)
    const ms = performance.now() - started
    assert.ok(ms < 100, `${q.slice(0, 60)}... took ${ms} ms`)
  }
})
