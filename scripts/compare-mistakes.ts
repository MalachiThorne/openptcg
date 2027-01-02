/**
 * Tests the comparison: puts a small mistake into a copy of this server, as a new server could have it, and sees whether scripts/compare.ts finds it. Your own folder is never changed.
 * Usage: npm run compare-mistakes             all of them, in about two minutes
 *        npm run compare-mistakes -- gzip     only those with "gzip" in their file or description
 * It asks only the questions that are always the same, and for a mistake in sorting the order of that field. It needs neither Go nor the shops: the prices are made up.
 * The first 18 once passed a whole comparison without being seen. To add one, write what it does, and a piece of code that is in the file exactly once.
 */
import { readFile, writeFile } from 'node:fs/promises'
import { availableParallelism, freemem } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { compare, readFrom } from './compare.ts'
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
]

const wanted = process.argv.slice(2).join(' ').toLowerCase(), chosen = MISTAKES.filter(({ file, what }) => `${file} ${what}`.toLowerCase().includes(wanted))
if (!chosen.length) throw new Error(`No mistake has "${wanted}" in its description`)
const sources = new Map(await Promise.all([...new Set(MISTAKES.map(({ file }) => file))].map(async (file) => [file, (await readFile(join(root, file), 'utf8')).replaceAll('\r\n', '\n')] as const)))
const lost = chosen.filter(({ file, find }) => sources.get(file)!.split(find).length !== 2)
if (lost.length) throw new Error(`The code has changed, so these mistakes need a new place, where "find" is there exactly once:\n${lost.map(({ file, what }) => `${file}: ${what}`).join('\n')}`)

/** Starts the server of that folder, lets `use` have its address, and stops it. */
async function withServer<T>(folder: string, use: (address: URL) => Promise<T>): Promise<T> {
  const ends: (() => unknown)[] = [], { start } = await import(pathToFileURL(join(folder, 'test/server.ts')).href) as typeof import('../test/server.ts')
  try {
    const { port, until } = await start({ after: (end: () => unknown) => { ends.push(end) } } as Parameters<typeof start>[0], { FAKE_SHOPS: 'good', HISTORY: 'on', RATE_LIMIT: '0', MAX_VISITOR_MS: '0' })
    await until(/prices/i)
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
