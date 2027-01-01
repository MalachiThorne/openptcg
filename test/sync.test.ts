import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { test } from 'node:test'
import { convertCard, learnPrints, learnSpecies } from '../scripts/convert.ts'
import { flaw, missingCards } from '../scripts/sync.ts'
import type { DexCard, DexSet } from '../scripts/tcgdex.ts'
import { loadCards, loadStore } from '../src/load.ts'
import type { RawCard } from '../src/types.ts'
import { copyProject } from './project.ts'

const dexCard = (number: string, name: string, more: Partial<DexCard> = {}): DexCard => ({ number, name, category: 'Pokemon', stage: 'Basic', hp: 60, types: ['Fire'], attacks: [{ name: { en: 'Hit' }, cost: ['Fire'], damage: 10 }], ...more })
const dexSet = (cards: DexCard[], more: Partial<DexSet> = {}): DexSet => ({ id: 'new', serie: 'sv', serieName: 'Scarlet & Violet', name: 'New', releaseDate: '2026/01/01', official: cards.length, cards, ...more })
const card = (id: string, name: string) => ({ id, name, number: id.split('-')[1], supertype: 'Pokémon', images: { small: '' } }) as RawCard

test('a run that fails leaves the imported cards alone', async (t) => {
  const project = await copyProject(t, { sets: [], cards: {} })
  await mkdir(join(project, 'imported'))
  await writeFile(join(project, 'imported/new.json'), '{}')
  const run = spawnSync(process.execPath, ['scripts/sync.ts', './no-such-folder'], { cwd: project, encoding: 'utf8' })
  assert.match(run.stderr, /ENOENT/)
  assert.deepEqual(await readdir(join(project, 'imported')), ['new.json'])
})

test('incomplete cards are refused', () => {
  const set = dexSet([]), convert = (more: Partial<DexCard>) => flaw(convertCard(dexCard('1', 'A', more), set, 'new', new Map()))
  assert.equal(convert({}), undefined)
  assert.equal(convert({ hp: undefined }), 'no HP')
  assert.equal(convert({ attacks: undefined }), 'no attacks or abilities')
  assert.equal(convert({ attacks: [{ name: {} }] }), 'an attack or ability is incomplete')
  assert.equal(convert({ category: 'Energy', energyType: 'Special', effect: undefined }), 'no text')
  assert.equal(convert({ category: 'Energy', energyType: 'Normal' }), undefined)
})

test('a regulation mark is a capital letter or nothing', () => {
  const mark = (regulationMark?: string) => convertCard(dexCard('1', 'A', { regulationMark }), dexSet([]), 'new', new Map()).regulationMark
  assert.deepEqual([mark('j'), mark('J'), mark('None'), mark()], ['J', 'J', undefined, undefined])
})

test('only cards we have under no number and no name are missing', () => {
  const dex = dexSet([dexCard('001', 'A'), dexCard('002', 'B'), dexCard('CC3', 'C'), dexCard('004', 'D')])
  assert.deepEqual(missingCards(dex, [card('x-1', 'A'), card('x-2', 'B spelled otherwise'), card('x-99', 'C')], new Set()).map((c) => c.name), ['D'])
  assert.deepEqual(missingCards(dex, ['5', '6', '7', '8'].map((n) => card(`x-${n}`, `Other ${n}`)), new Set()), [], 'a full set that is numbered differently')
})

test("a card takes the labels TCGdex leaves out from another print of it, but keeps its own artist and number", () => {
  const print = { ...card('old-5', 'Z ex'), hp: '60', subtypes: ['Basic', 'Tera', 'ex'], rules: ['Tera rule', 'ex rule'], artist: 'Somebody', attacks: [{ name: 'Hit', damage: '10', convertedEnergyCost: 1 }], weaknesses: [{ type: 'Water', value: '×2' }] }
  const converted = convertCard(dexCard('007', 'Z ex', { illustrator: 'Else' }), dexSet([]), 'new', new Map(), learnPrints([print]))
  assert.deepEqual([converted.id, converted.artist, converted.subtypes, converted.rules, converted.weaknesses], ['new-7', 'Else', ['Basic', 'Tera', 'ex'], ['Tera rule', 'ex rule'], [{ type: 'Water', value: '×2' }]])
})

test('a picture from another host replaces both sizes, and only for cards we have', async () => {
  const store = await loadStore('original')
  const pictures = JSON.parse(await readFile(new URL('../mapping/pictures.json', import.meta.url), 'utf8')) as Record<string, { images: { small: string; large: string } }>
  for (const [id, { images }] of Object.entries(pictures)) {
    assert.ok(store.cardById.has(id), id)
    assert.ok(images.small && images.large && new URL(images.small).host === new URL(images.large).host, id)
  }
})

test('sets and cards whose picture is missing at TCGdex use one from another host', async () => {
  const store = await loadStore('original')
  const missing = JSON.parse(await readFile(new URL('../corrections/mfb.json', import.meta.url), 'utf8').catch(() => '{}')) as object
  assert.equal(Object.keys(missing).length, 32)
  assert.ok(store.cards.filter((c) => c.set.id === 'mfb' && Number(c.number) <= 32).every((c) => c.images.small!.startsWith('https://tcgplayer-cdn.tcgplayer.com/product/')))
  for (const id of ['miscp', 'mcd23', 'mcd24', 'mee']) assert.deepEqual(store.setById.get(id)!.images, { symbol: `https://images.scrydex.com/pokemon/${id}-symbol/symbol`, logo: `https://images.scrydex.com/pokemon/${id}-logo/logo` })
  assert.deepEqual(store.setById.get('mep')!.images, { symbol: 'https://assets.tcgdex.net/en/me/mep/symbol.png', logo: 'https://images.scrydex.com/pokemon/mep-logo/logo' }, 'the symbol at TCGdex works')
})

test("every English card and set has the picture fields, because the official Python SDK cannot read one without them", async () => {
  const store = await loadStore('original')
  assert.deepEqual(store.cards.filter((c) => !c.images.small || !c.images.large).map((c) => c.id), [])
  assert.deepEqual(store.sets.filter((set) => !set.images.symbol || !set.images.logo).map((set) => set.id), [])
})

test('the picture check covers sets, and looks at the picture a correction chose', async (t) => {
  const images = (host: string) => ({ small: `https://${host}/small`, large: `https://${host}/large` })
  const set = (id: string, logo: string) => ({ id, name: id, series: 'X', total: 1, legalities: {}, releaseDate: '2020/01/01', updatedAt: '', images: { symbol: 'https://works/symbol', logo } })
  const project = await copyProject(t, {
    sets: [set('good', 'https://works/logo'), set('bad', 'https://gone/logo'), set('none', 'https://images.scrydex.com/pokemon/none-logo/logo')],
    cards: { good: [{ ...card('good-1', 'A'), images: images('gone') }, { ...card('good-2', 'B'), images: images('gone') }] },
  })
  await mkdir(join(project, 'corrections'))
  await writeFile(join(project, 'corrections/good.json'), JSON.stringify({ 'good-1': { images: images('works') } }))
  await writeFile(join(project, 'mapping/pictures.json'), '{}')
  const web = `globalThis.fetch = async (url) => new Response(null, url.startsWith('https://works/') ? { status: 200 } : url.includes('scrydex') && !url.endsWith('symbol') ? { status: 200, headers: { etag: url.endsWith('logo') ? 'no-logo' : 'no-card' } } : { status: 404 })`
  const run = spawnSync(process.execPath, ['--import', `data:text/javascript,${encodeURIComponent(web)}`, 'scripts/pictures.ts', '--all'], { cwd: project, encoding: 'utf8' })
  assert.equal(run.status, 0, run.stderr)
  assert.match(run.stdout, /1 have no picture anywhere:\n\n- `good`: 2\n/)
  assert.match(run.stdout, /2 of 3 sets lack a symbol or logo:\n\n- `bad`: logo\n- `none`: logo\n/)
})

test('imported cards are complete, linked and allowed where they should be', async () => {
  const { datasets } = await loadCards(['imported/'])
  const imported = datasets.slice(1).flatMap((data) => Object.values(data.cards).flat())
  assert.ok(imported.length >= 380)
  assert.deepEqual(imported.filter(flaw).map((c) => c.id), [])
  assert.ok(learnSpecies(imported).size > 50)
  const base = new Set(Object.values(datasets[0]!.cards).flat().map((c) => c.id))
  assert.deepEqual(imported.filter((c) => base.has(c.id)).map((c) => c.id), [], 'the base data already has these')
  const store = await loadStore('original')
  const meganium = store.cardById.get('mep-1')!
  assert.deepEqual([meganium.name, meganium.hp, meganium.subtypes, meganium.legalities!.standard, meganium.set.total], ['Meganium', '160', ['Stage 2'], 'Legal', store.cards.filter((c) => c.set.id === 'mep').length])
  assert.ok(store.links['mep-1']!.tp)
  assert.equal(store.cardById.get('miscp-1')!.legalities!.expanded, undefined, 'Ancient Mew')
})
