import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { ShopSet } from '../scripts/sets.ts'
import type { ShopRow } from '../scripts/shops.ts'
import type { DexCard } from '../scripts/tcgdex.ts'
import { attackOf, complete, learnKnown, nameOf, readRow, readSet } from '../scripts/tcgplayer.ts'
import { loadStore } from '../src/load.ts'
import type { RawCard } from '../src/types.ts'

const known = learnKnown([
  { id: 'a-1', name: 'Ho-Oh-EX', number: '1', supertype: 'Pokémon', images: { small: '' }, nationalPokedexNumbers: [250], attacks: [{ name: 'Random Spark', convertedEnergyCost: 1 }] },
  { id: 'a-2', name: 'Ho-Oh ex', number: '2', supertype: 'Pokémon', images: { small: '' }, nationalPokedexNumbers: [250] },
] as RawCard[])
const row = (productId: number, name: string, data: Record<string, string>): ShopRow => ({ productId, name, imageCount: 1, extendedData: Object.entries(data).map(([key, value]) => ({ name: key, value })) })
const attack = (value: string) => { const a = attackOf(value, known)!; return [a.cost, a.name.en, a.damage, a.effect!.en] }

test('attacks are read however the shop wrote them', () => {
  assert.deepEqual(attack('[2G] Vine Whip (30) '), [['Grass', 'Colorless', 'Colorless'], 'Vine Whip', '30', ''])
  assert.deepEqual(attack('[M][C][C] Blast (20x) <br> Discard 2 W Energy from this Pokemon.'), [['Metal', 'Colorless', 'Colorless'], 'Blast', '20×', 'Discard 2 Water Energy from this Pokémon.'])
  assert.deepEqual(attack('[0] Lead <br> Draw a card.'), [[], 'Lead', '', 'Draw a card.'])
  assert.deepEqual(attack('[1] Call for Family - Search your deck.'), [['Colorless'], 'Call for Family', '', 'Search your deck.'])
  assert.deepEqual(attack('[L] Random Spark This attack does 10 damage to 1 of your opponent’s Pokémon. <em>(Don’t apply Weakness.)</em>'), [['Lightning'], 'Random Spark', '', "This attack does 10 damage to 1 of your opponent's Pokémon. (Don't apply Weakness.)"])
  assert.deepEqual(attack('[G] Hit (10) <br>It does 30 more <em>(before applying Weakness.)</em>')[3], 'It does 30 more (before applying Weakness).')
  assert.equal(attackOf('Tackle (10)', known), undefined, 'no cost')
})

test('names lose the shop\'s notes, and "ex" is not "-EX"', () => {
  const name = (text: string) => nameOf(row(1, text, {}), known)
  assert.deepEqual(['Ho-oh ex', 'Lycanroc (#16 Non-Holo)', "Boss's Orders [Giovanni] (CLV)", 'Poke Ball (CLB)'].map(name), ['Ho-Oh ex', 'Lycanroc', "Boss's Orders (Giovanni)", 'Poké Ball'])
})

test('general rules are not repeated in a card\'s own text', () => {
  const text = (html: string, type = 'Supporter') => { const card = readRow(row(1, 'X', { 'Card Type': type, CardText: html }), '1', known); return [card.trainerType, card.effect?.en] }
  assert.deepEqual(text('<span style="color:red">Note: This card is <strong>NOT</strong> legal.</span><br> Draw 2 cards. <br>You may play only 1 Supporter card during your turn <em>(before your attack)</em>'), ['Supporter', 'Draw 2 cards.'])
  assert.deepEqual(text('Draw 7 cards. You may play only 1 Supporter card during your turn', 'Trainer'), ['Supporter', 'Draw 7 cards.'])
  assert.deepEqual(text('Draw 7 cards', 'Trainer'), ['Item', 'Draw 7 cards.'])
})

test('a card without attacks, or without what they cost, is completed from its own product only', () => {
  const rows = new Map([[7, row(7, 'Pikachu (#14)', { Number: '14/30', 'Card Type': 'Lightning', HP: '60', 'Attack 1': '[1L] Spark (20)' })]])
  const card: DexCard = { number: '14', name: 'Pikachu', category: 'Pokemon', hp: 60 }
  assert.deepEqual(complete(card, 7, rows, known).attacks![0]!.cost, ['Lightning', 'Colorless'])
  const free = { ...card, attacks: [{ name: { en: 'Spark' }, damage: 20 }] }
  assert.deepEqual(complete(free, 7, rows, known).attacks, [{ name: { en: 'Spark' }, damage: 20, cost: ['Lightning', 'Colorless'] }])
  assert.equal(complete({ ...card, name: 'Raichu' }, 7, rows, known).attacks, undefined, 'another card')
  assert.equal(complete(card, undefined, rows, known), card)
})

test('a set with a missing or doubled number is refused', () => {
  const set: ShopSet = { id: 'x', group: 1, name: 'X', series: 'Other', releaseDate: '2026/01/01', cards: 2, number: (r) => r.extendedData.find((d) => d.name === 'Number')?.value }
  const energy = (id: number, number: string) => row(id, 'Fire Energy', { Number: number, 'Card Type': 'Basic Energy' })
  assert.equal(readSet(set, [energy(1, '1'), energy(2, '2')], known).dex.cards.length, 2)
  assert.throws(() => readSet(set, [energy(1, '1')], known), /lacks number 2/)
  assert.throws(() => readSet(set, [energy(1, '1'), energy(2, '1')], known), /lists number 1 twice/)
})

const store = await loadStore('original')
const card = (id: string) => store.cardById.get(id)!

test('the sets read from TCGplayer are whole, and match what is printed on the cards', () => {
  for (const [id, total] of Object.entries({ mcd26: 15, clv: 34, clc: 34, clb: 34, tksms: 30, tksmn: 30, tksml: 30, mfb: 34, tkxyb: 30, tkxylatia: 30, tkxylatio: 30, tkxyn: 30, tkxyp: 30, tkxysu: 30, tkxysy: 30, tkxyw: 30 })) {
    const cards = store.cards.filter((c) => c.set.id === id)
    assert.deepEqual([cards.length, cards[0]!.set.total, cards[0]!.set.printedTotal], [total, total, total], id)
    assert.deepEqual(cards.map((c) => Number(c.number)), Array.from({ length: total }, (_, i) => i + 1), id)
  }
  // Read from the pictures of the cards. TCGplayer has another name for each of these attacks.
  assert.deepEqual([card('mcd26-2'), card('mcd26-6'), card('clv-4'), card('clc-11')].map((c) => c.attacks!.map((a) => a.name)), [['Combustion Chain', 'Heat Blast'], ['Avenging Knuckle', 'Accelerating Stab'], ['Call for Family', 'Toxic Spore'], ['Thunder Jolt']])
  assert.equal(store.links['clv-3']!.tp, 527885)
})

test('attacks that look free really are', () => {
  const FREE = ['Lead', 'Healing Milk', 'Beacon', 'Defense Curl']
  const imported = store.cards.filter((c) => /^(tk[a-z]{3}|cl[vcb]$|mcd2[346]|mfb|me[ep]$)/.test(c.set.id))
  assert.ok(imported.length > 600)
  assert.deepEqual(imported.flatMap((c) => (c.attacks ?? []).filter((a) => !a.cost!.length && !FREE.includes(a.name)).map((a) => `${c.id} ${a.name}`)), [])
  assert.deepEqual(card('tkxysy-30').attacks!.map((a) => a.cost!.length), [1, 3])
})

test('cards made for play at home are never tournament legal, even when the same card is', () => {
  assert.equal(card('me3-80').legalities!.standard, 'Legal', 'Poké Ball')
  assert.deepEqual([card('clv-21').legalities, store.setById.get('clv')!.legalities, card('mfb-1').legalities], [{}, {}, {}])
  assert.deepEqual([card('mcd26-1').legalities!.standard, card('mcd26-2').legalities!.standard], ['Legal', undefined], 'marks H and G')
})
