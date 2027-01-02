/**
 * Writes what today's code answers in version 1, for internal/api to compare with. The Go tests run it by themselves. Nothing of it is kept in git: the texts belong to others.
 * Usage: node scripts/golden/v1.ts          prints [method, address, headers, status, headers of the answer, content] for each question
 *                                          Of the odd values each filter for cards gets every sixth, because all of them take half a minute
 *        node scripts/golden/v1.ts all      with every odd value for every filter
 *        node scripts/golden/v1.ts made-up  prints [card, filter, value, content] for cards that leave out what every real one has
 *        node scripts/golden/v1.ts speed    how long Node needs for some searches, to compare with: go test -run xxx -bench V1 ./internal/api
 * Far more questions, over HTTP: npm run compare
 */
import { createApp } from '../../src/app.ts'
import { loadStore } from '../../src/load.ts'
import type { Store } from '../../src/store.ts'
import { handleV1 } from '../../src/v1.ts'

/** Every filter with values that some cards or sets have, and that some have not. */
const CARDS: Record<string, string[]> = {
  id: ['base1-4', 'BASE1-5'], name: ['charizard', 'é'], nationalPokedexNumber: ['6', 'gte1000'], imageUrl: ['base1', 'https'], imageUrlHiRes: ['hires', 'x'], types: ['fire', 'Wat'], supertype: ['pokémon', 'TRAINER'], subtype: ['mega', 'stage 2'],
  evolvesFrom: ['char', 'eevee'], ability: ['object', 'x'], ancientTrait: ['object', 'x'], level: ['gt50', '12'], hp: ['lt60', '120'], retreatCost: ['colorless', 'color'], convertedRetreatCost: ['gte4', '0'], number: ['4', 'gt200'],
  artist: ['arita', 'mitsuhiro arita'], rarity: ['rare', 'common'], series: ['base', 'sword'], set: ['base', 'jungle'], setCode: ['base1', 'base'], text: ['prize', 'discard'], attacks: ['object', 'slash'], resistances: ['fighting', 'x'], weaknesses: ['fire', 'wat'],
  contains: ['ancientTrait', 'ability'], attackDamage: ['gte200', '30+'], attackCost: ['free', 'dragon'], attackName: ['slash', 'undefined'], attackText: ['heads', 'undefined'], abilityName: ['energy burn', 'undefined'], abilityText: ['once', 'undefined'], abilityType: ['poke-body', 'pokémon power'],
}
const SETS: Record<string, string[]> = {
  code: ['base1', 'BASE2'], ptcgoCode: ['bs', 'undefined'], name: ['base', 'é'], series: ['sword', 'x'], totalCards: ['gte300', '102'], standardLegal: ['true', 'false'], expandedLegal: ['TRUE', 'gte1'], releaseDate: ['1999', '01/09'], symbolUrl: ['base1', 'x'], logoUrl: ['logo', 'x'], updatedAt: ['2020', ':00'],
}
/** No field at all, or one that only the other kind has. */
const UNKNOWN = ['colour', 'Name', 'constructor', '__proto__', 'toString', 'hasOwnProperty', 'q', 'images', 'abilities', 'legalities.standard', '', ' name']
const ODD = [' ', ',', '|', '||', ',|', '|x', 'x,', 'undefined', 'null', '[object Object]', '*', '\u0301', 'ガ', '😀', "’", 'gte', 'gt0', 'gte0', 'lte0', 'lt1', 'lte1', 'GT1', 'gt 1', 'gt1.5', 'gt-1', 'xgt1', 'gt1x', 'gt1|lt1', 'gt1,lt5', `gt${'9'.repeat(400)}`, `lte${'9'.repeat(400)}`, '１', 'true', '0', '00']
const PAGES = ['', ' ', '0', '-1', '-0', '1', '2', '3', '1.9', '0.5', '-5', 'x', '1e1', '1e400', '-1e400', '0x10', '0b11', '+2', 'NaN', 'Infinity', '1_0', '1000', '1001', '9'.repeat(20), '٣', '2,3']
const ELSEWHERE = ['', '/', '/cards/', '//cards//base1-4/', '/cards/base1-4', '/cards/sm75-1', '/cards/xy7-54', '/cards/none', '/cards/BASE1-4', '/cards/__proto__', '/cards/SV3_ja-66', '/cards/base1-4?name=x&page=x', '/cards/a%2Fb', '/cards/%FF', '/cards/base1-4/prices', '/cards/base1-4/x/y', '/sets/base1', '/sets/sv3', '/sets/none', '/sets/none/x', '/types', '/types?page=2&name=x', '/types/Fire', '/subtypes', '/supertypes', '/supertypes/x', '/rarities', '/nothing', '/nothing/x', '/constructor', '/Cards']

const query = (...pairs: [string, string][]) => pairs.map((pair) => pair.map(encodeURIComponent).join('=')).join('&')
function* addresses(): Iterable<string> {
  yield* ELSEWHERE.map((end) => `/v1${end}`)
  for (const [kind, filters] of [['cards', CARDS], ['sets', SETS]] as const) {
    const ask = (...pairs: [string, string][]) => `/v1/${kind}?pageSize=3&${query(...pairs)}`, names = Object.entries(filters)
    yield `/v1/${kind}`
    for (const [i, [name, [one, other]]] of names.entries()) {
      // Once, twice, in both orders, either, both, one of them empty, and with the next filter.
      yield* [ask([name, one!]), ask([name, other!]), ask([name, one!], [name, other!]), ask([name, other!], [name, one!]), ask([name, one!], [name, one!]), ask([name, `${one}|${other}`]), ask([name, `${one},${other}`]), ask([name, ''], [name, one!])]
      const [next, [value]] = names[(i + 1) % names.length]!
      yield* [ask([name, one!], [next, value!]), ask([name, one!], [next, value!], ['colour', 'x'])]
      yield* ODD.filter((_, nth) => process.argv[2] === 'all' || kind === 'sets' || nth % 6 === i % 6).map((odd) => ask([name, odd]))
    }
    for (const name of [...UNKNOWN, ...Object.keys(kind === 'cards' ? SETS : CARDS)]) yield* ['x', ',', 'undefined', ''].map((value) => ask([name, value]))
    for (const page of PAGES) yield* [`/v1/${kind}?name=base&${query(['page', page])}&pageSize=2`, `/v1/${kind}?name=gyarados&${query(['pageSize', page])}`]
    yield* [`/v1/${kind}?page=2&page=3&pageSize=2&pageSize=4`, `/v1/${kind}?pageSize=&pageSize=4&name=base`, `/v1/${kind}?Page=2&name=base`]
  }
}

const SET = { id: 'x1', name: 'X', series: 'Y' }
const MADE_UP = [
  { id: 'x1-1', name: 'Bare', images: {}, set: SET },
  { id: 'x1-2', name: 'Empty', images: { small: '' }, set: SET, hp: '', types: [], subtypes: [], rules: [], abilities: [], attacks: [], weaknesses: [], resistances: [], retreatCost: [], nationalPokedexNumbers: [] },
  { id: 'x1-3', name: 'Gaps', images: {}, set: SET, subtypes: ['Star'], abilities: [{}], attacks: [{}, { name: 'A', cost: [] }], weaknesses: [{}], resistances: [{ type: 'Fire' }], evolvesFrom: null },
  { id: 'x1-4', name: 'Star', images: {}, set: SET, subtypes: ['Basic', 'Star'], hp: ' ', level: 'X', convertedRetreatCost: 0, abilities: [{ name: 'B' }, { name: 'C' }], weaknesses: [{ type: 'Water' }] },
  { id: 'x1-5', name: 'Mega', images: {}, set: SET, subtypes: ['MEGA', 'EX'], hp: '1e2', level: 'Infinity', attacks: [{ name: 'A', damage: '' }, { damage: '20', cost: ['Fire'] }] },
  { id: 'x1-6', name: 'Null', images: {}, set: SET, hp: null, rarity: null, artist: null, level: null, convertedRetreatCost: null, retreatCost: ['', 'Fire'], types: [null] },
]
if (process.argv[2] === 'made-up') {
  const values = ['', ',', '|', 'x', 'a', 'undefined', 'null', 'object', 'star', 'gte0', 'lte0', 'gt10', 'lt999', 'fire', 'water', 'ability', 'attacks', 'text', 'weaknesses', 'resistances', 'ancientTrait']
  const lines: string[] = []
  for (const card of MADE_UP) for (const name of Object.keys(CARDS)) for (const value of values) {
    const answer = handleV1({ cardsByNumber: [card] } as unknown as Store, 'cards', undefined, new URLSearchParams([[name, value]]))
    lines.push(JSON.stringify([card, name, value, await answer.text()]))
  }
  // Not before all of it has arrived: a slow reader would lose the rest.
  await new Promise((done) => process.stdout.write(`${lines.join('\n')}\n`, done))
  process.exit()
}

const store = await loadStore('original'), app = createApp(() => store)
const ask = (address: string) => app(new Request(new URL(address, 'http://localhost')))
if (process.argv[2] === 'speed') {
  const searches: Record<string, string> = { 'name': 'name=charizard', 'whole set': 'setCode=swsh1', 'text of attacks': 'attackText=flip', 'four filters': 'types=fire&hp=gte100&subtype=basic&attackDamage=gt50', 'everything': '' }
  for (const [name, search] of Object.entries(searches)) {
    for (let i = 0; i < 30; i++) await ask(`/v1/cards?${search}`).text()
    const rounds = Array.from({ length: 6 }, () => { const started = performance.now(); for (let i = 0; i < 20; i++) ask(`/v1/cards?${search}`); return ((performance.now() - started) / 20).toFixed(2) })
    console.log(name, rounds.join(' '), 'ms')
  }
  const some = { cardsByNumber: store.cardsByNumber.slice(0, 1000) } as unknown as Store
  for (const [name, piece] of [['attackText', 'gt1'], ['attackText', 'zz'], ['hp', 'gt999'], ['hp', 'x'], ['contains', 'x'], ['abilityText', 'zz']] as const) {
    const params = new URLSearchParams([[name, `${piece}|`.repeat(15_000 / (piece.length + 1))]])
    const rounds = Array.from({ length: 6 }, () => { const started = performance.now(); handleV1(some, 'cards', undefined, params); return Math.round(performance.now() - started) })
    console.log(`${name}=${piece}|${piece}|…, 1,000 cards`, rounds.join(' '), 'ms')
  }
} else {
  for (const address of addresses()) {
    const answer = ask(address)
    process.stdout.write(`${JSON.stringify(['GET', address, {}, answer.status, Object.fromEntries(answer.headers), await answer.text()])}\n`)
  }
}
