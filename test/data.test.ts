/** Checks the real card data: prices that belong to the right card, and which cards are allowed in tournaments. */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { loadStore } from '../src/load.ts'

const store = await loadStore('original')
const standard = (id: string) => store.cardById.get(id)!.legalities!.standard

test('no two cards share a shop product', () => {
  for (const shop of ['tp', 'cm'] as const) {
    const seen = new Map<number, string>()
    const shared: string[] = []
    for (const [id, link] of Object.entries(store.links)) {
      const product = link[shop]
      if (product === undefined) continue
      if (seen.has(product)) shared.push(`${seen.get(product)} and ${id}`)
      seen.set(product, id)
    }
    // The same Trainer cards came in both halves of these trainer kits, and Cardmarket sells them once.
    assert.deepEqual(shared, shop === 'cm' ? ['tk1a-9 and tk1b-9', ...[19, 21, 23, 25].map((n) => `tksml-${n} and tksmr-${n}`)] : [])
  }
})

test('cards that once had the wrong product now have their own', () => {
  // Checked by hand against the shops' product lists.
  const expected = { 'ex4-89': ['cm', 276066], 'gym1-66': ['cm', 274202], 'neo2-1': ['cm', 274512], 'neo2-20': ['cm', 274531], 'cel25c-113_A': ['tp', 250337], 'cel25c-114_A': ['tp', 250338], 'swsh9tg-TG16': ['tp', 264221], 'bw11-RC22': ['tp', 88712] } as const
  for (const [id, [shop, product]] of Object.entries(expected)) assert.equal(store.links[id]![shop], product, id)
})

test('nearly every card has a price link at both shops', () => {
  const links = Object.values(store.links)
  assert.ok(links.filter((l) => l.tp).length > 20_400)
  assert.ok(links.filter((l) => l.cm).length > 20_300)
})

test('Standard follows the 2026 rotation', () => {
  assert.equal(standard('sv3-125'), undefined, 'mark G has left')
  assert.equal(standard('sv8-1'), 'Legal', 'mark H')
  assert.equal(standard('me55-1'), 'Legal', 'mark J, never marked in the source data')
  assert.equal(standard('me3-1'), 'Legal')
  assert.equal(standard('base1-98'), 'Legal', 'basic Fire Energy from 1999')
  assert.equal(standard('xy1-140'), undefined, 'Fairy Energy')
  assert.equal(store.setById.get('sv3')!.legalities.standard, undefined)
  assert.equal(store.setById.get('me55')!.legalities.standard, 'Legal')
  assert.ok(store.cards.every((card) => card.legalities!.standard === undefined || card.legalities!.standard === 'Legal'))
})

test('a Supporter is the same card whoever is in the picture, and a small mark counts', () => {
  for (const id of ['sv2-172', 'sv2-248', 'sv2-265']) assert.equal(standard(id), 'Legal', "Boss's Orders (Ghetsis), printed again as me1-114")
  assert.equal(standard('mep-51'), 'Legal')
  assert.equal(standard('sv1-189'), undefined, "Professor's Research has no newer print")
  for (const id of ['clb-19', 'clc-19', 'clv-19']) assert.equal(standard(id), undefined, 'the Classic decks are for play at home')
  assert.deepEqual([...new Set(store.cards.flatMap((card) => card.regulationMark ?? []))].sort(), ['D', 'E', 'F', 'G', 'H', 'I', 'J'])
})

test('cards checked against their picture stay right', () => {
  const card = (id: string) => store.cardById.get(id)!
  assert.equal(card('me55c-69').supertype, 'Pokémon')
  assert.deepEqual(card('me5-42').subtypes, ['Basic'])
  for (const [name, number] of [['Pawmot', 923], ['Klinklang', 601], ["Iono's Kilowattrel", 941], ['Azumarill ex', 184], ["Larry's Dudunsparce ex", 982]] as const) {
    assert.deepEqual(new Set(store.cards.filter((c) => c.name === name).flatMap((c) => c.nationalPokedexNumbers)), new Set([number]), name)
  }
})

test("a set's total covers every card in it", () => {
  for (const set of store.sets) assert.ok(store.cards.filter((card) => card.set.id === set.id).length <= set.total, set.id)
})

test('nearly every card has a rarity', () => {
  const without = store.cards.filter((card) => !card.rarity).map((card) => card.id)
  assert.ok(without.length <= 35, without.join())
  assert.ok(store.cards.filter((card) => card.set.id === 'mcd22').every((card) => card.rarity === 'Promo'))
  assert.equal(store.cardById.get('dv1-21')!.rarity, 'Rare Holo')
})

test('the text at the bottom of a card is the printed one', () => {
  // Read from the pictures. Each has another print with the same text.
  const expected = { 'sv6pt5-50': /^Its genetic code is irregular\./, 'sv7-113': /^It can evolve into a variety of forms\./, 'sv8pt5-71': /^It has a habit of biting at Clauncher/, 'sv10-200': /^Feared and loathed by many/, 'me1-58': /^The horns on its head/, 'mep-93': /^When it is angered/, 'clv-16': /^It is not satisfied unless/ }
  for (const [id, text] of Object.entries(expected)) assert.match(store.cardById.get(id)!.flavorText ?? '', text, id)
  // These three differ from their other prints: two have a text of their own, and one has none.
  for (const id of ['svp-191', 'svp-192', 'clc-15']) assert.equal(store.cardById.get(id)!.flavorText, undefined, id)
})
