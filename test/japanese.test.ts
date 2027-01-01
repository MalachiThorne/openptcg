/** Japanese cards: how they are read from TCGdex, and that they stay apart from the English ones. */
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { pathToFileURL } from 'node:url'
import { convertJapanese, fillFromPrints } from '../scripts/convert.ts'
import { replaceFiles } from '../scripts/folder.ts'
import { japaneseId, japaneseSet, machineTranslated } from '../scripts/sync-japanese.ts'
import type { DexCard, DexSet } from '../scripts/tcgdex.ts'
import { createApp } from '../src/app.ts'
import { loadJapanese, loadStore } from '../src/load.ts'
import type { RawCard } from '../src/types.ts'
import { copyProject } from './project.ts'

const dexCard = (more: Partial<DexCard> = {}): DexCard => ({ number: '006', name: 'リザードンex', category: 'Pokemon', stage: 'Stage2', hp: 330, types: ['Darkness'], ...more })
const dexSet = (cards: DexCard[], more: Partial<DexSet> = {}): DexSet => ({ id: 'SV3', serie: 'SV', serieName: 'スカーレット', name: '黒炎の支配者', releaseDate: '2023/07/28', official: 108, cards, ...more })

test('Japanese text keeps its signs and spaces, and nothing is filled in', () => {
  const text = '「基本[炎]エネルギー」を　3枚まで選ぶ。 <にげる>'
  assert.deepEqual(convertJapanese(dexCard({ attacks: [{ name: { ja: 'バーニングダーク', en: 'Burning Darkness' }, cost: ['Fire'], damage: '180＋', effect: { ja: text } }], evolveFrom: { en: 'Charmeleon' }, weaknesses: [{ type: 'Grass', value: 'x2' }], resistances: [{ type: 'Fire' }] }), 'SV3_ja'), {
    id: 'SV3_ja-6', name: 'リザードンex', supertype: 'Pokémon', subtypes: ['Stage 2', 'ex'], hp: '330', types: ['Darkness'],
    attacks: [{ name: 'バーニングダーク', cost: ['Fire'], convertedEnergyCost: 1, damage: '180+', text }], weaknesses: [{ type: 'Grass', value: '×2' }], number: '6', images: {},
  })
  assert.deepEqual(convertJapanese(dexCard({ name: '博士の研究', category: 'Trainer', trainerType: 'Supporter', effect: { ja: '7枚引く。' } }), 'x').rules, ['7枚引く。'], 'no English rule for Supporters')
  assert.deepEqual(convertJapanese(dexCard({ dexId: [384.1, 6] }), 'x').nationalPokedexNumbers, [6], 'TCGdex has 384.1 on some Rayquaza')
  assert.equal(convertJapanese(dexCard({ name: '炎', category: 'Energy' }), 'x').subtypes, undefined, 'TCGdex does not say whether this Energy is basic')
})

test('leftovers from the websites TCGdex read are removed', () => {
  const convert = (more: Partial<DexCard>) => convertJapanese(dexCard(more), 'x')
  const text = (ja: string) => convert({ attacks: [{ name: { ja: 'ワザ' }, effect: { ja } }] }).attacks![0]!.text
  assert.equal(text('{D}と[P]と[炎]、{Y}[N]、[相手]と{X}'), '[悪]と[超]と[炎]、[妖][竜]、[相手]と{X}', 'energy is written one way, and nothing else in brackets changes')
  const card = convert({ attacks: [{ name: { ja: 'ヒット&amp;アウェー' } }], abilities: [{ type: 'Ability', name: { ja: 'A&amp;lt;' }, effect: { ja: '{W}' } }] })
  assert.deepEqual([card.attacks![0]!.name, card.abilities![0]], ['ヒット&アウェー', { name: 'A&lt;', text: '[水]', type: 'Ability' }])
  const rules = (ja: string) => convert({ category: 'Trainer', effect: { ja } }).rules
  assert.deepEqual([rules('&copy;Pokémon/Nintendo/Creatures/GAME FREAK'), rules('{R}を1枚引く。')], [undefined, ['[炎]を1枚引く。']])
  assert.deepEqual([convert({ evolveFrom: { ja: 'nullV' } }).evolvesFrom, convert({ evolveFrom: { ja: 'リザード' } }).evolvesFrom], [undefined, 'リザード'])
  const empty = convert({ illustrator: '', description: { ja: '' }, resistances: [{ type: 'Colorless' }] })
  assert.deepEqual(['artist', 'flavorText', 'resistances'].filter((field) => field in empty), [])
})

test('the label at the end of a Japanese name wins over a wrong one from TCGdex', () => {
  const labels = (name: string, more: Partial<DexCard> = {}) => convertJapanese(dexCard({ name, regulationMark: 'F', ...more }), 'x').subtypes
  assert.deepEqual(labels('リザードンex', { suffix: 'EX' }), ['Stage 2', 'ex'])
  assert.deepEqual(labels('アルセウスVSTAR', { stage: 'VMAX' }), ['VSTAR'])
  assert.deepEqual(labels('ピカチュウ&ゼクロムGX', { stage: 'Basic', suffix: 'TAG TEAM-GX' }), ['Basic', 'TAG TEAM', 'GX'])
  assert.deepEqual(labels('アンノーンV', { stage: 'Basic', regulationMark: undefined }), ['Basic'], 'the letter of an old Unown')
})

test('abilities that TCGdex lists as attacks become abilities', () => {
  const card = convertJapanese(dexCard({ abilities: [{ type: 'Ability', name: { 'zh-tw': '星星誕生' }, effect: {} }], attacks: [{ name: { ja: 'トリニティノヴァ' }, cost: ['Colorless'], damage: 200 }, { name: { ja: '特性' } }, { name: { ja: 'スターバース' }, effect: { ja: '2枚まで選ぶ。' } }] }), 'x')
  assert.deepEqual(card.attacks?.map((attack) => attack.name), ['トリニティノヴァ'])
  assert.deepEqual(card.abilities, [{ name: 'スターバース', text: '2枚まで選ぶ。', type: 'Ability' }])
})

test('a set that a machine translated from English is noticed', () => {
  const cards = (...texts: string[]) => texts.map((ja) => convertJapanese(dexCard({ attacks: [{ name: { ja: 'ワザ' }, effect: { ja } }, { name: { ja: 'ふむ' } }] }), 'x'))
  // The first two are from TCGdex's PMCG1, the others from SV3.
  const fake = ['このポケモンから10ダメージを癒します。', 'コインをひっくり返します。頭の場合、相手のアクティブなポケモンが毒されます。'], real = ['自分の山札を1枚引く。', '相手がすでにとったサイドの枚数×30ダメージ追加。']
  assert.equal(machineTranslated(cards(...fake)), true)
  assert.equal(machineTranslated(cards(...real, fake[0]!)), false, 'one odd text does not cost a whole set')
  assert.equal(machineTranslated(cards()), false)
})

test('only pictures that TCGdex has are linked', () => {
  const { set, cards } = japaneseSet(dexSet([dexCard(), dexCard({ number: '007' })]), { ja: { SV: { SV3: { '006': {} } } }, univ: { SV: { SV3: { symbol: '1' } } } })
  assert.deepEqual(cards.map((card) => card.images), [{ small: 'https://assets.tcgdex.net/ja/SV/SV3/006/low.png', large: 'https://assets.tcgdex.net/ja/SV/SV3/006/high.png' }, {}])
  assert.deepEqual(set.images, { symbol: 'https://assets.tcgdex.net/univ/SV/SV3/symbol.png' })
  assert.deepEqual([set.id, set.printedTotal, set.total], ['SV3_ja', 108, 2])
})

test('IDs from TCGdex cannot leave the folder or take the place of another card', async (t) => {
  assert.deepEqual(['neo1', 'S-P', 'CS1.5'].map(japaneseId), ['neo1_ja', 'SP_ja', 'CS1.5_ja'])
  for (const id of ['../../src/app', '..', 'a/b', 'a\\b', 'C:x', '', 'a\n']) assert.throws(() => japaneseId(id), /not a safe set ID/, id)
  assert.throws(() => japaneseSet(dexSet([dexCard({ number: '../1' })]), {}), /not a safe card number/)
  assert.throws(() => japaneseSet(dexSet([dexCard({ number: '06' }), dexCard({ number: '006' })]), {}), /Two cards would be SV3_ja-6/)

  const folder = await mkdtemp(join(tmpdir(), 'openptcg-'))
  t.after(() => rm(folder, { recursive: true, force: true }))
  const inside = pathToFileURL(join(folder, 'in') + '/')
  for (const names of [['../out.json'], ['ok.json', '..\\out.json'], ['.json'], ['SM4a.json', 'SM4A.json']]) await assert.rejects(replaceFiles(inside, new Map(names.map((name) => [name, '{}']))), /not a safe file name|Two sets/, names.join())
  assert.deepEqual(await readdir(folder), [], 'nothing was written')
  await replaceFiles(inside, new Map([['old.json', '1']]))
  await replaceFiles(inside, new Map([['new.json', '2']]))
  assert.deepEqual(await readdir(inside), ['new.json'])
})

test('the script reads the cards that have a Japanese name, and leaves the English files alone', async (t) => {
  const project = await copyProject(t), clone = join(project, 'clone')
  const files: Record<string, string> = {
    'clone/data-asia/SV.ts': `const serie = { id: 'SV', name: { ja: 'スカーレット' } }`,
    'clone/data-asia/SV/SV3.ts': `const set = { id: 'SV3', name: { ja: '黒炎の支配者' }, serie: serie, cardCount: { official: 3 }, releaseDate: { ja: '2023-07-28', th: '2023-09-29' } }`,
    'clone/data-asia/SV/SV3/001.ts': `const card = { set: Set, name: { ja: 'ナゾノクサ' }, category: 'Pokemon', hp: 50, attacks: [{ name: { ja: 'ふむ' } }] }`,
    'clone/data-asia/SV/SV3/002.ts': `const card = { set: Set, name: { 'zh-tw': '走路草' }, category: 'Pokemon' }`,
    'clone/data-asia/SV/SV4.ts': `const set = { id: 'SV4', name: { ja: '空' }, serie: serie, cardCount: { official: 9 }, releaseDate: '2024-01-01' }`,
    'clone/data-asia/SV/SV5.ts': `const set = { id: 'SV5', name: { ja: '金星' }, serie: serie, cardCount: { official: 1 }, releaseDate: '2024-01-01' }`,
    'clone/data-asia/SV/SV5/001.ts': `const card = { set: Set, name: { ja: '金星' }, category: 'Trainer', effect: { ja: 'カードを1枚引きます。' } }`,
    'clone/data-asia/SV/CSV1C.ts': `const set = { id: 'CSV1C', name: { 'zh-cn': '亘古开来' }, serie: serie, cardCount: { official: 9 }, releaseDate: '2024-01-01' }`,
    'shops/tcgdex_pictures.json': '{}',
    'imported/sv3.json': '{}',
    'imported/ja/gone_ja.json': '{}',
  }
  for (const [name, text] of Object.entries(files)) {
    await mkdir(join(project, name, '..'), { recursive: true })
    await writeFile(join(project, name), text)
  }
  const run = spawnSync(process.execPath, ['scripts/sync-japanese.ts', clone, join(project, 'shops')], { cwd: project, encoding: 'utf8' })
  assert.equal(run.status, 0, run.stderr)
  assert.match(run.stdout, /^1 cards in 1 sets. 1 more sets have a name but no cards./)
  assert.match(run.stdout, /Without a picture: 1\n- Without a rarity: 1\n/)
  assert.match(run.stdout, /translated them from English: SV5_ja \(1 cards\)/)
  assert.match(run.stdout, /SV3_ja \(1 of 3\)/)
  assert.deepEqual((await readdir(join(project, 'imported'))).sort(), ['ja', 'sv3.json'])
  assert.deepEqual(await readdir(join(project, 'imported/ja')), ['SV3_ja.json'])
  const saved = JSON.parse(await readFile(join(project, 'imported/ja/SV3_ja.json'), 'utf8'))
  assert.equal(saved.sets[0].releaseDate, '2023/07/28')
  assert.equal(saved.cards.SV3_ja[0].name, 'ナゾノクサ')
})

test('a card learns what it evolves from, and its Pokédex number, when every other print of that name agrees', () => {
  const print = (name: string, more: Partial<RawCard> = {}): RawCard => ({ id: 'x-1', name, number: '1', supertype: 'Pokémon', subtypes: ['Stage 1'], images: {}, ...more })
  const filled = (...cards: RawCard[]) => { const { evolvesFrom, nationalPokedexNumbers } = fillFromPrints(cards)[0]!; return [evolvesFrom, nationalPokedexNumbers] }
  const known = print('ピジョン', { evolvesFrom: 'ポッポ', nationalPokedexNumbers: [17] })
  assert.deepEqual(filled(print('ピジョン'), known, known), ['ポッポ', [17]])
  const other = print('ピジョン', { evolvesFrom: 'ピジョット', nationalPokedexNumbers: [18] })
  for (const prints of [[known, other], [known, other, other], [known, other, known]]) assert.deepEqual(filled(print('ピジョン'), ...prints), [undefined, undefined], 'two answers')
  assert.deepEqual(filled(print('ピジョンex'), known), [undefined, undefined], 'another name')
  assert.deepEqual(filled(print('ピジョン', { evolvesFrom: 'イーブイ', nationalPokedexNumbers: [1] }), known), ['イーブイ', [1]], 'what is there stays')
  assert.deepEqual(filled(print('ピジョン', { subtypes: ['Basic'] }), known), [undefined, [17]], 'the Prism Star Lunala is Basic, while others evolve')
  assert.deepEqual(filled(print('ピジョン', { supertype: 'Trainer', subtypes: ['Item'] }), known), [undefined, undefined])
  assert.deepEqual(filled(print('アーケン'), print('アーケン', { evolvesFrom: '古びたはねの化石', nationalPokedexNumbers: [566] })), [undefined, [566]], 'each series has its own fossil cards')
})

const english = await loadStore('original'), japanese = await loadJapanese()
const app = createApp(() => english, undefined, japanese)
const get = async (path: string, from = app) => { const answer = from(new Request(`http://x${path}`)); return { status: answer.status, body: await answer.json() as any } }
const names = async (q: string) => new Set((await get(`/ja/v2/cards?select=name&q=${encodeURIComponent(q)}`)).body.data.map((card: { name: string }) => card.name)) as Set<string>

test('no Japanese card or set has the ID of an English one, in any mix of capitals', () => {
  assert.ok(japanese.cards.length > 11_000)
  const lower = (items: { id: string }[]) => new Set(items.map((item) => item.id.toLowerCase()))
  for (const kind of ['cards', 'sets'] as const) {
    assert.equal(lower(japanese[kind]).size, japanese[kind].length)
    const taken = lower(english[kind])
    assert.deepEqual([...lower(japanese[kind])].filter((id) => taken.has(id)), [])
  }
})

test('the English addresses do not know Japanese cards', async () => {
  const alone = createApp(() => english)
  for (const path of ['/v2/cards?q=id:*_ja*', '/v2/cards?pageSize=1', '/v2/sets?select=id', '/v2/rarities', '/v2/cards/SV3_ja-66', '/v2/sets/SV3_ja', '/v1/cards/SV3_ja-66', '/v1/sets']) assert.deepEqual(await get(path), await get(path, alone), path)
  assert.equal((await get('/v2/cards/SV3_ja-66')).status, 404)
  assert.equal((await get('/ja/v2/cards/sv3-125')).status, 404)
})

test('Japanese cards have the same addresses with /ja in front', async () => {
  const { data } = (await get('/ja/v2/cards/SV3_ja-66')).body
  assert.deepEqual([data.name, data.hp, data.set.name], ['リザードンex', '330', '黒炎の支配者'])
  assert.deepEqual([data.legalities, data.set.legalities, data.tcgplayer], [{}, {}, undefined], 'our source does not say what Japan allows')
  assert.ok(japanese.cards.some((card) => card.regulationMark === 'J') && [...japanese.cards, ...japanese.sets].every((item) => Object.keys(item.legalities!).length === 0))
  assert.deepEqual((await get('/ja/v2/sets/SV3_ja?select=id,total')).body.data, { id: 'SV3_ja', total: 141 })
  const page = (await get('/ja/v2/cards?q=set.id:sv3_ja&orderBy=-number&pageSize=2&page=2&select=number')).body
  assert.deepEqual(page, { data: [{ number: '139' }, { number: '138' }], page: 2, pageSize: 2, count: 2, totalCount: 141 })
  for (const path of ['/ja', '/ja/v2', '/ja/v1/cards', '/ja/health', '/ja/v2/cards/SV3_ja-66/prices', '/ja/v2/cards/none', '/fr/v2/cards']) assert.equal((await get(path)).status, 404, path)
  assert.equal((await get('/ja/v2/cards', createApp(() => english))).status, 404, 'when they are turned off')
})

test('no Japanese card has website code, "null", a second spelling of energy or an empty field', () => {
  const wrong = (pattern: RegExp) => japanese.cards.filter((card) => pattern.test(JSON.stringify(card))).map((card) => card.id)
  for (const pattern of [/&\w+;/, /"null/, /\{[A-Z]\}|\[[A-Z]\]/, /"(artist|flavorText|evolvesFrom|rarity|value)":""/]) assert.deepEqual(wrong(pattern), [], String(pattern))
  assert.ok(wrong(/\[炎\]/).length > 0)
})

test('facts from other prints are on the cards', () => {
  const card = (id: string) => japanese.cardById.get(id)!
  for (const [id, from] of [['S4a_ja-295', 'コアルヒー'], ['S12_ja-54', 'イワンコ'], ['SV3_ja-88', 'ポッポ']] as const) assert.equal(card(id).evolvesFrom, from, id)
  for (const [id, number] of [['S9_ja-14', 6], ['SV2D_ja-49', 1003]] as const) assert.deepEqual(card(id).nationalPokedexNumbers, [number], id)
  for (const id of ['SV8a_ja-5', 'S9a_ja-3', 'S4a_ja-71', 'SM5M_ja-34', 'SV2D_ja-31']) assert.equal(card(id).evolvesFrom, undefined, `${id}: other prints do not agree`)
  for (const id of ['SM5M_ja-32', 'SM5S_ja-43']) assert.equal(card(id).evolvesFrom, undefined, `${id} is Basic`)
  assert.equal(card('SM5S_ja-38').evolvesFrom, undefined, 'evolves from the fossil card of its own series')
})

test('a Japanese word is found inside a longer name', async () => {
  const mew = await names('name:ミュウ')
  assert.ok(mew.has('ミュウ') && mew.has('ミュウex'))
  assert.ok(!mew.has('ミュウツー') && [...mew].every((name) => /ミュウ(?!ツ)/.test(name)), 'Mewtwo is another word')
  assert.ok((await names('name:ミュウツー')).has('ロケット団のミュウツーex'))
  assert.ok((await names('name:ひかる')).has('ひかるミュウ'))
  assert.deepEqual(await names('!name:ミュウ'), new Set(['ミュウ']))
  assert.ok((await names('name:ミュウ OR name:ピカチュウ')).size > mew.size)
})

test('the marks that make another Japanese letter count, accents still do not', async () => {
  assert.ok((await names('name:バサギリ')).has('バサギリ'))
  assert.equal((await names('name:ハサキリ')).size, 0)
  assert.deepEqual(await names('name:バサギリ'.normalize('NFD')), await names('name:バサギリ'))
  assert.ok((await get('/v2/cards?q=name:"poke ball"')).body.totalCount > 0)
})
