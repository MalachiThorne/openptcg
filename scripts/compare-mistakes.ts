/**
 * Tests the comparison: puts a small mistake into a copy of this server, as a new server could have it, and sees whether scripts/compare.ts finds it. Your own folder is never changed.
 * Usage: npm run compare-mistakes             all of them, in about three minutes
 *        npm run compare-mistakes -- gzip     only those with "gzip" in their file or description
 * It asks only the questions that are always the same, and for a mistake in sorting the order of that field. It needs neither Go nor the shops: the prices are made up.
 * The first 18 once passed a whole comparison without being seen. To add one, write what it does, and a piece of code that is in the file exactly once.
 */
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { availableParallelism, freemem, tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { openHistory } from '../src/history.ts'
import { compare, readFrom, zoneWithAnotherDay } from './compare.ts'
import { allQuestions, fixedQuestions, type Question } from './compare-questions.ts'
import { copyProject, removeCopy, root } from './copy-project.ts'

type Mistake = { file: string; what: string; find: string; put: string; /** Found by sorting by this field, and not by the questions that are always the same. */ sort?: string }
const inFile = (name: string, mistakes: [what: string, find: string, put: string, sort?: string][]): Mistake[] => mistakes.map(([what, find, put, sort]) => ({ file: `src/${name}.ts`, what, find, put, ...(sort && { sort }) }))

/** These 18 passed 116,607 questions. */
const MISTAKES: Mistake[] = [
  ...inFile('http', [
    ['the ETag of the very answer is not recognised', 'ifNoneMatch !== undefined && ifNoneMatch.split', "ifNoneMatch !== undefined && !ifNoneMatch.includes(etag) && ifNoneMatch.split"],
    ['GZIP in capitals is not understood', 'part.toLowerCase().split', 'part.split'],
    ['"gzip;q=0.0" still gets gzip', String.raw`/^q=0(\.0*)?$/`, '/^q=0$/'],
  ]),
  ...inFile('app', [
    ['of a repeated q the last one counts', "params.get('q')?.trim()", "params.getAll('q').at(-1)?.trim()"],
    ['q=* finds nothing special', "asked === '*' || asked === '*:*'", "asked === '*:*'"],
    ['q=*:* is a mistake', "asked === '*' || asked === '*:*'", "asked === '*'"],
    ['any number of sort fields is accepted', 'keys.length > MAX_SORT_FIELDS', 'keys.length > 1000'],
    ['a space in select belongs to the field', "params.get('select')?.split(',').map((field) => field.trim())", "params.get('select')?.split(',')"],
    ['pageSize=+5 is a number', String.raw`/^\d+$/.test(text)`, String.raw`/^\+?\d+$/.test(text)`],
    ['past prices go back as far as anybody likes', 'MAX_HISTORY_DAYS)', 'Infinity)'],
    ['something below a Japanese card is ignored', "resource === 'v2' && rest.length === 0 ?", "resource === 'v2' ?"],
  ]),
  ...inFile('query', [
    ['numbers in a range are read as Go reads them', 'v === null || (v !== \'\' && Number.isFinite(Number(v)))', "v === null || /^[+-]?(\\d[\\d_]*(\\.\\d*)?|\\.\\d+)(e[+-]?\\d+)?$/.test(v) || v === 'inf'"],
    ['dates with dashes are refused', String.raw`/^\d{4}([/-]\d\d([/-]\d\d(`, String.raw`/^\d{4}([/]\d\d([/]\d\d(`],
    ['a T between date and time is refused', String.raw`([ t]\d\d:\d\d`, String.raw`([ ]\d\d:\d\d`],
    ['"or" in small letters is a word to look for', '.toUpperCase() !== word', ' !== word'],
    ['only 40 brackets may stand in each other', 'MAX_DEPTH = 50', 'MAX_DEPTH = 40'],
    ['the quote ‘ is another character', "/[’‘]/g", '/[’]/g'],
  ]),
  ...inFile('server', [
    ['every fiftieth question on a connection in use gets no answer', '  const connection = open.get(incoming.socket)\n', '  const connection = open.get(incoming.socket)\n  if (connection?.used && ((globalThis as any).asked = ((globalThis as any).asked ?? 0) + 1) % 50 === 0) { incoming.socket.resetAndDestroy(); return }\n'],
  ]),
  // Found later, by changing one thing after the other in src/ and seeing which changes no question noticed.
  ...inFile('http', [['"W/" in front of an ETag makes it another one', String.raw`tag.trim().replace(/^W\//, '')`, 'tag.trim()']]),
  ...inFile('server', [
    ['answers of exactly 1024 bytes are packed too', 'body.length > 1024', 'body.length >= 1024'],
    ['TRACE is a method like POST', 'method: incoming.method,', "method: incoming.method === 'TRACE' ? 'POST' : incoming.method,"],
    ['what came too long is called a mistake like any other', "error.code === 'HPE_HEADER_OVERFLOW' ? 431", "error.code === 'HPE_HEADER_OVERFLOW' ? 400"],
  ]),
  ...inFile('app', [
    ['two neighbours deep in the order of one field change places', '  return rows.map(({ item }) => item)\n', '  if (rows.length > 20_000) [rows[9_000], rows[9_001]] = [rows[9_001]!, rows[9_000]!]\n  return rows.map(({ item }) => item)\n', 'name'],
    ['numbers such as TG04 are sorted as text', "path[0] === 'number' ? digits(value) : comparable(value)", 'comparable(value)'],
    ['cards without the sort field stand under "undefined"', '      if (y === undefined) return -1\n', ''],
    ['a + or - inside a sort field is left out too', "key.replace(/^[-+]/, '')", "key.replace(/[-+]/, '')"],
    ['asking for something inside a missing price fails', "v && typeof v === 'object'", "typeof v === 'object'"],
    ['past prices show a reverse holo that was never printed', 'if (link?.reverse !== 1) delete cardmarket.prices.reverseHoloTrend', ''],
    ['a card that one shop does not have is asked for there', 'product === undefined ? {} : ', ''],
    ['/v2/sets/<card>/prices has the prices of that card', "version === 'v2' && resource === 'cards' && extra", "version === 'v2' && extra"],
  ]),
  // Shown by people who looked at the comparison with fresh eyes.
  ...inFile('server', [['only the first of two Accept-Encoding lines counts', "String(incoming.headers['accept-encoding'] ?? '')", "String(incoming.headersDistinct['accept-encoding']?.[0] ?? '')"]]),
  ...inFile('app', [['past prices begin and end on the day it is here, and not in UTC', 'new Date(Date.now() - back * 24 * 60 * 60 * 1000).toISOString().slice(0, 10)', "new Date(Date.now() - back * 24 * 60 * 60 * 1000).toLocaleDateString('sv')"]]),
  ...inFile('prices', [['prices are never old', '> STALE_AFTER', '> Infinity'], ['prices are old one day too late', 'STALE_AFTER = 3 *', 'STALE_AFTER = 4 *'], ['prices are old one day too early', 'STALE_AFTER = 3 *', 'STALE_AFTER = 2 *']]),
  ...inFile('query', [
    ['a word such as OR ends only at a usual space', String.raw`/[\s(]/.test(input[at + word.length] ?? '')`, String.raw`/[ \t\n\r(]/.test(input[at + word.length] ?? '')`],
    ['\\n inside quotes is a new line', '      text += input[at++]\n    }\n    if (input[at] !== \'"\') fail()', '      text += input[at - 1] === \'\\\\\' && input[at] === \'n\' ? (at++, \'\\n\') : input[at++]\n    }\n    if (input[at] !== \'"\') fail()'],
  ]),
  ...inFile('store', [['accents count in the order of names', "typeof value === 'number' ? value : fold(String(value))", "typeof value === 'number' ? value : String(value)", 'name']]),
  ...inFile('query', [
    ['[* TO *] finds only numbers', 'if (from.value === null && to.value === null) return () => true', ''],
    ['"" as the end of a range is 0', "(v !== '' && Number.isFinite(Number(v)))", 'Number.isFinite(Number(v))'],
    ['an attack without damage does 0', "within(v) && (typeof raw === 'number' || /^\\d+(\\.\\d+)?$/.test(String(raw)))", 'within(v)'],
    ['whatever stands before TO is skipped', String.raw`/^\s+TO\s/`, String.raw`/\s+TO\s/`],
    ['a T between date and time finds nothing', ".replace('t', ' ')", ''],
    ['only the first ‘ becomes another quote', "/[’‘]/g", '/[’‘]/'],
  ]),
  ...inFile('v1', [
    ['a card without an ability has one called "undefined"', 'value !== undefined && fold', 'fold'],
    ['"xgte100" means at least 100', String.raw`/^(gte|gt|lte|lt)(\d+)$/`, String.raw`/(gte|gt|lte|lt)(\d+)$/`],
    ['a part of a retreat cost is enough', "'hp', 'retreatCost', ", "'hp', "],
  ]),
]

const wanted = process.argv.slice(2).join(' ').toLowerCase(), chosen = MISTAKES.filter(({ file, what }) => `${file} ${what}`.toLowerCase().includes(wanted))
if (!chosen.length) throw new Error(`No mistake has "${wanted}" in its description`)
const sources = new Map(await Promise.all([...new Set(MISTAKES.map(({ file }) => file))].map(async (file) => [file, (await readFile(join(root, file), 'utf8')).replaceAll('\r\n', '\n')] as const)))
const lost = chosen.filter(({ file, find }) => sources.get(file)!.split(find).length !== 2)
if (lost.length) throw new Error(`The code has changed, so these mistakes need a new place, where "find" is there exactly once:\n${lost.map(({ file, what }) => `${file}: ${what}`).join('\n')}`)

/** Made-up prices for a card with a reverse holo, two without, and one that also TCGplayer has. That shop's are just old enough to be stale. */
const links = JSON.parse(await readFile(join(root, 'mapping/links.json'), 'utf8')) as Record<string, { tp?: number; cm?: number }>
const ago = (days: number) => new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString().slice(0, 10).replaceAll('-', '/')
const prices = {
  tcgplayer: { updatedAt: ago(3), products: { [links['sv3-125']!.tp!]: { holofoil: { low: 1, mid: 2, high: 3, market: 2.5, directLow: null } } } },
  cardmarket: { updatedAt: ago(2), products: Object.fromEntries(['base2-45', 'base1-4', 'xy7-54', 'sv3-125'].map((id) => links[id]!.cm!).map((idProduct) => [idProduct, { idProduct, avg: 7, low: 1, trend: 5, 'avg-holo': 9, 'low-holo': 2, 'trend-holo': 8 }])) },
}
async function pastPrices(): Promise<Buffer> {
  const folder = await mkdtemp(join(tmpdir(), 'openptcg-')), file = join(folder, 'history.db'), history = openHistory(file)
  for (const back of [3659, 100, 40, 1, 0]) await history.saveToday({ tcgplayer: { ...prices.tcgplayer, updatedAt: ago(back) }, cardmarket: { ...prices.cardmarket, updatedAt: ago(back) } })
  history.close()
  const whole = await readFile(file)
  await rm(folder, { recursive: true })
  return whole
}
const history = await pastPrices()

/** Starts the server of that folder, lets `use` have its address, and stops it. */
async function withServer<T>(folder: string, use: (address: URL) => Promise<T>): Promise<T> {
  const ends: (() => unknown)[] = [], { start } = await import(pathToFileURL(join(folder, 'test/server.ts')).href) as typeof import('../test/server.ts')
  try {
    const { port } = await start({ after: (end: () => unknown) => { ends.push(end) } } as Parameters<typeof start>[0], { PRICES: 'off', HISTORY: 'on', RATE_LIMIT: '0', MAX_VISITOR_MS: '0', TZ: zoneWithAnotherDay() }, JSON.stringify(prices), history)
    return await use(new URL(`http://127.0.0.1:${port}`))
  } finally { for (const end of ends) await end() }
}

const started = performance.now(), missed: Mistake[] = [], side = Math.max(1, Math.min(3, Math.floor(availableParallelism() / 4), Math.floor(freemem() / 1.5e9), chosen.length))
console.log(`${chosen.length} mistakes, ${side} at a time.`)
await withServer(root, async (good) => {
  const fixed = fixedQuestions(), all = chosen.some(({ sort }) => sort) ? await allQuestions(readFrom(good)) : []
  /** The first job has no mistake. If a difference shows there, the others say nothing. */
  const queue: (Mistake | undefined)[] = [undefined, ...chosen]
  await Promise.all(Array.from({ length: side }, async () => {
    const folder = await copyProject()
    try {
      while (queue.length) {
        const mistake = queue.shift(), { file, find, put, sort } = mistake ?? {}
        if (mistake) await writeFile(join(folder, file!), sources.get(file!)!.replace(find!, () => put!))
        const questions: Question[] = sort ? all.filter(({ name }) => name.startsWith(`GET /v2/cards?orderBy=${sort}&`)) : fixed
        const { differences, dropped } = await withServer(folder, (address) => compare([good, address], questions, []))
        if (mistake) await writeFile(join(folder, file!), sources.get(file!)!)
        if (!mistake) { if (differences.length || dropped.some(Boolean)) throw new Error(`Without any mistake there are differences too, so nothing can be said: ${JSON.stringify(differences[0])}`); continue }
        const seen = new Set(differences.map(({ question }) => question))
        if (!seen.size) missed.push(mistake)
        console.log(`${seen.size ? `found in ${String(seen.size).padStart(4)} answers` : 'MISSED               '} ${file!.slice(4, -3)}: ${mistake.what}${seen.size ? `  <- ${[...seen].sort((a, b) => a.length - b.length)[0]!.slice(0, 120)}` : ''}`)
      }
    } finally { await removeCopy(folder) }
  }))
})
const took = `${Math.round((performance.now() - started) / 1000)} s`
if (missed.length) { console.error(`\n${missed.length} of ${chosen.length} mistakes were missed (${took}). Each needs a question in scripts/compare-questions.ts:\n${missed.map(({ file, what }) => `${file}: ${what}`).join('\n')}`); process.exitCode = 1 }
else console.log(`\nThe comparison found every mistake (${took}).`)
// Connections that wait for more questions would keep this program open.
process.exit()
