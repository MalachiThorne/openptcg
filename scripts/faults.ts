/**
 * Tests the tests: puts small faults into copies of the code, one at a time, and says which ones no test notices. Your own folder is never changed.
 * Usage: npm run faults              all of them, in about fifteen minutes
 *        npm run faults -- limit     only those with "limit" in their file or description
 * A fault that slips through means that a test is missing. Add one, or give the fault a `harmless` with the reason.
 * To add a fault, write what it does, and a piece of code that is in the file exactly once.
 */
import { execFileSync, spawn, spawnSync } from 'node:child_process'
import { cp, mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { availableParallelism, freemem, tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

type Fault = { file: string; what: string; find: string; put: string; harmless?: string }
const inFile = (name: string, faults: [what: string, find: string, put: string, harmless?: string][]): Fault[] =>
  faults.map(([what, find, put, harmless]) => ({ file: `src/${name}.ts`, what, find, put, ...(harmless && { harmless }) }))

const FAULTS: Fault[] = [
  ...inFile('query', [
    ['accents count in a search', String.raw`.replace(/(?![\u3099\u309A])\p{M}/gu, '')`, ''],
    ['the marks that make another Japanese letter are ignored', String.raw`(?![\u3099\u309A])`, ''],
    ['[60 TO 120] leaves out 60', '(from.inclusive && v === low)', 'false'],
    ['{60 TO 120} includes 120', '(to.inclusive && v === high)', 'v === high'],
    ['> works like >=', '{ value: end(), inclusive }, open', '{ value: end(), inclusive: true }, open'],
    ['a date range leaves out its last day', '(to.inclusive && stop === high)', 'false'],
    ['a badly written date is not refused', 'if (value !== null) dateEnd(value)', '{}'],
    ['brackets may be nested without end', 'if (++depth > MAX_DEPTH) fail()\n    const inner', 'const inner'],
    ['! finds names with more words too', "kind: exact ? 'exact' : 'words'", "kind: 'words'"],
    ['- and NOT do nothing', '(item) => !inner(item)', '(item) => inner(item)'],
    ['OR between different fields means AND', 'parts.some((fits) => fits(item))', 'parts.every((fits) => fits(item))'],
    ['OR between different fields looks only in the first', '|| part.field !== (field ??= part.field)', '|| (field ??= part.field) === undefined'],
    ['? stands for nothing', "pattern[p] === '?' || ", ''],
    ['"venusaur-ex" finds "Venusaur ex"', 'if (hyphenated && !folded.includes(text)) return false', ''],
    ['the words of a phrase may stand anywhere', 'words[start + i] === word', 'words.includes(word)'],
    ['a search may take as long as it likes', 'i % 32 === 0 && performance.now() > deadline', 'i < 0 && performance.now() > deadline'],
    ["JavaScript's own names count as fields in a search", "return typeof source === 'object' && Object.hasOwn(source, name) && anyAt(", "return typeof source === 'object' && anyAt("],
    ['a quote that never ends is accepted', `if (input[at] !== '"') fail()`, ''],
  ]),
  ...inFile('lookup', [
    ['cards found by different words lose their order', '[...all].sort((a, b) => a - b)', '[...all]'],
    ['OR forgets the part that has no word list', 'if (!found || (room.left -= found.length) < 0) return undefined', 'if (!found) continue\n      if ((room.left -= found.length) < 0) return undefined'],
    ['joining long lists has no end', '(room.left -= found.length) < 0', 'false'],
  ]),
  ...inFile('app', [
    ['the first page is the second', '(page - 1) * pageSize, page * pageSize', 'page * pageSize, (page + 1) * pageSize'],
    ['a page can have 500 cards', 'MAX_PAGE_SIZE = 250', 'MAX_PAGE_SIZE = 500'],
    ['totalCount counts the page', 'totalCount: found.length', 'totalCount: data.length'],
    ['count is the size that was asked for', 'count: data.length', 'count: pageSize'],
    ['page 0 is accepted', 'Number(text) < 1', 'Number(text) < 0'],
    ['a page number too large for JSON is accepted', 'if (!Number.isSafeInteger(page))', 'if (page < 0)'],
    ['-name sorts like name', 'return order * keys[i]!.sign', 'return order'],
    ['only the first sort field counts', 'for (let i = 0; i < keys.length; i++)', 'for (let i = 0; i < 1; i++)'],
    ['cards without the sort field come first', 'if (x === undefined) return 1\n      if (y === undefined) return -1', 'if (x === undefined) return -1\n      if (y === undefined) return 1'],
    ['numbers such as TG04 are sorted as text', "path[0] === 'number' ? digits(value) : comparable(value)", 'comparable(value)'],
    ['any number of sort fields is accepted', 'keys.length > MAX_SORT_FIELDS', 'keys.length > 10_000'],
    ['"set,set.name" gives only the name', 'group.includes(head) ? undefined : ', ''],
    ['errors are kept by caches', "status === 200 ? 'public, max-age=300' : 'no-store'", "'public, max-age=300'"],
    ['good answers are kept for a day', 'max-age=300', 'max-age=86400'],
    ['browsers may guess what an answer is', "'X-Content-Type-Options': 'nosniff', ", ''],
    ['web pages cannot follow price links', '{ Location: target, ...CORS }', '{ Location: target }'],
    ['an unknown card is a 400', 'if (!item) return failure(404)', 'if (!item) return failure(400)'],
    ['an address that cannot be read is a 500', ' || error instanceof URIError', ''],
    ['HEAD is refused', " && request.method !== 'HEAD'", ''],
    ['past prices go back a hundred years', 'MAX_HISTORY_DAYS = 3660', 'MAX_HISTORY_DAYS = 36600'],
    ['past prices start a day too early', 'date(days - 1)', 'date(days)'],
    ['past prices show a reverse holo that was never printed', 'if (link?.reverse !== 1) delete cardmarket.prices.reverseHoloTrend', ''],
    ['/ja/v2 has the English cards', 'handleV2(japanese, id, extra', 'handleV2(store, id, extra'],
    ['/health never says which version runs', "process.env.VERSION || 'dev'", "'dev'"],
    ['/health says how many English cards there are in Japanese', 'cards: japanese.cards.length', 'cards: store.cards.length'],
  ]),
  ...inFile('prices', [
    ['the middle price is the market price', 'mid: number(row.midPrice)', 'mid: number(row.marketPrice)'],
    ['a missing price is 0', 'Number.isFinite(value) ? value : null', 'Number.isFinite(value) ? value : 0'],
    ["Cardmarket's broken trend is shown", '(number(other) ?? 0) / 5)', '(number(other) ?? 0) / 5000)'],
    ['a download that lost half of the prices is accepted', ' || now < before * 0.9', ''],
    ['prices are old only after a month', 'STALE_AFTER = 3 *', 'STALE_AFTER = 30 *'],
    ['every card has a reverse holo price', '(reverse ? number(row[`${key}-holo`]) ?? 0 : 0)', '(number(row[`${key}-holo`]) ?? 0)'],
    ['the Cardmarket link has the number of the other shop', 'idProduct=${link.cm}', 'idProduct=${link.tp}'],
    ["Cardmarket's prices have the date of the other shop", 'updatedAt: prices.cardmarket!.updatedAt', 'updatedAt: prices.tcgplayer?.updatedAt ?? prices.cardmarket!.updatedAt'],
    ["Cardmarket's averages of one and seven days are swapped", "avg1: normal('avg1'), avg7: normal('avg7')", "avg1: normal('avg7'), avg7: normal('avg1')"],
    ['the lowest price for a good card is the average', "lowPriceExPlus: normal('low')", "lowPriceExPlus: normal('avg')"],
    ['tcgcsv.com is asked without a pause', 'setTimeout(resolve, TCGCSV_PAUSE)', 'setTimeout(resolve, 0)'],
    ['another address for Cardmarket is ignored', "addressSetting('CARDMARKET_URL', 'https://downloads.s3.cardmarket.com/productCatalog/priceGuide/price_guide_6.json')", "'https://downloads.s3.cardmarket.com/productCatalog/priceGuide/price_guide_6.json'"],
    ['a shop that never answers is waited for without end', ', signal: AbortSignal.timeout(60_000)', ''],
    ['everything is downloaded again although nothing is new', 'if (saved?.updatedAt === updatedAt) return saved', ''],
    ['an old price stays when the shop drops the product', '    delete card.tcgplayer\n', ''],
  ]),
  ...inFile('collect', [
    ['prices are written straight into their file', 'await writeFile(temporary, content)\n  await rename(temporary, file)', 'await writeFile(file, content)'],
    ['after a problem the next look is in 6 hours', '(complete ? 6 : 1)', '6'],
  ]),
  ...inFile('history', [
    ['cents are cut off, not rounded', 'Math.round(price * 100)', 'Math.floor(price * 100)'],
    ['past prices ignore the last day asked for', ' && date <= to', ''],
    ['a day counts as saved before it is', 'const queue = [...rows.values()]', 'for (const date of days.keys()) mark.run(SHOP[shop], date)\n    const queue = [...rows.values()]'],
  ]),
  ...inFile('limit', [
    ['one request fewer than promised', 'entry.requests <= perMinute', 'entry.requests < perMinute'],
    ['every address of an IPv6 network counts alone', 'full.slice(0, 4)', 'full.slice(0, 8)'],
    ['the minute never starts again', 'windowEnds = time + MINUTE; used = new Map()', 'windowEnds = time + MINUTE'],
    ['one more request left than there is', 'perMinute - entry.requests)', 'perMinute - entry.requests + 1)'],
    ['Retry-After is in milliseconds', "'Retry-After': String(seconds)", "'Retry-After': String(seconds * 1000)"],
    ['web pages cannot read Retry-After', ", 'Access-Control-Expose-Headers': 'Retry-After'", ''],
    ['the time a visitor used does not count', 'busyMs !== 0 && entry.ms >= busyMs', 'busyMs < 0'],
  ]),
  ...inFile('answers', [
    ['finished answers outlive new prices', 'clear(): void { kept.clear(); ', 'clear(): void { '],
    ['errors are kept and sent again', 'answer.status === 200 && ', ''],
    ['an answer begun with the old prices is kept', 'begun !== version || ', ''],
    ['the memory for answers has no end', 'if (bytes <= maxBytes) break', 'if (bytes > 0) break'],
    ['the past prices of a card are kept over midnight', ' && !isPastPrices(answer)', ''],
  ]),
  ...inFile('http', [
    ['"gzip;q=0" still gets gzip', String.raw` && !settings.some((setting) => /^q=0(\.0*)?$/.test(setting))`, ''],
    ['the ETag only looks at the beginning', "hash('sha1', body, 'base64url')", "hash('sha1', body.subarray(0, 300), 'base64url')"],
    ['an ETag without W/ is not recognised', String.raw`tag.trim().replace(/^W\//, '')`, 'tag.trim()'],
  ]),
  ...inFile('server', [
    ['somebody who cannot read gzip gets gzip', "`${zipped ? 'gzip' : 'plain'} ${address}`", 'address'],
    ['/health counts for the limit', String.raw`!/^\/health\/*(?:\?|$)/.test(address) && `, ''],
    ["a browser's first question counts for the limit", "incoming.method !== 'OPTIONS' && ", ''],
    ['copies for everybody say what one visitor has left', "throughCopies && headers['cache-control'] !== 'no-store'", 'false'],
    ['copies of our own tests are left behind', "if (ourTest) headers['cache-control'] = 'no-store'", ''],
    ['visitors can choose the address they are counted under', ".split(',').at(-1)!", ".split(',').at(0)!"],
    ['answers that were taken still count as unread', "outgoing.once('close', () => limiter.release(client))", ''],
    ['a stop cuts off answers under way', '    stopping = true\n', '    process.exit(0)\n'],
    ['people who keep asking hold a stop up', '    stopping = true\n', ''],
    ['a stop waits for connections that ask nothing', 'if (!used) socket.destroy()', 'if (!used) continue'],
    ['a stop turns away whoever has just connected', 'if (!used) socket.destroy() }), 500)', 'if (!used) socket.destroy() }), 0)'],
    ['a stop does not say that the connection will close', "if (stopping) outgoing.setHeader('Connection', 'close')", ''],
    ['a stop does not close connections after their last answer', 'if (stopping) closeFinished()', ''],
    ['a stop cuts off answers that a slow line has only a part of', 'NetServer.prototype.close.call(server, ', 'server.close('],
    ['a stop takes everybody off after half a second', 'process.exit(0), 5000)', 'process.exit(0), 500)'],
    ['a stop forgets what was counted since the last time', 'async () => { await days?.save(); process.exit(0) }', 'async () => { process.exit(0) }'],
    ['a history that cannot be saved makes the whole update fail', ".catch((error) => console.error('Price history was not saved:', error))", ''],
    ['new prices do not reach finished answers', '  answers.clear()\n', ''],
    ['a damaged history stops the server', 'then restart:`, error)\n    return undefined', 'then restart:`, error)\n    throw error'],
    ['hundreds of requests at once may wait on one connection', 'MAX_WAITING = 20', 'MAX_WAITING = 20_000'],
    ['a search that is too long gets no proper answer', "error.code === 'HPE_HEADER_OVERFLOW' ? 431 : ", ''],
    ['our own tests count as visitors', '    if (ourTest) return\n', ''],
  ]),
  ...inFile('store', [
    ['a set says fewer cards than it has', 'total: Math.max(set.total, members.length)', 'total: set.total'],
    ['a correction by hand loses against a script', 'for (const file of corrections)', 'for (const file of corrections.toReversed())'],
    ['an attack without damage lacks the field', "damage: attack.damage ?? ''", 'damage: attack.damage'],
    ['the fields of a card come in another order', "'number', 'artist', 'rarity', 'flavorText'", "'artist', 'number', 'rarity', 'flavorText'"],
    ['without an order, cards come by their number as text', 'digits(a.number) - digits(b.number) || 0', 'compare(a.number, b.number)'],
  ]),
  ...inFile('legality', [
    ['a regulation mark that rotated out is still legal', "['H', 'I', 'J']", "['G', 'H', 'I', 'J']"],
    ['an older print of a legal card is not legal', ' || reprinted.has(sameCard(card))', ''],
  ]),
  ...inFile('v1', [
    ['dates put the day first', "'$2/$3/$1'", "'$3/$2/$1'"],
    ['gte works like gt', 'have >= limit', 'have > limit'],
    [', means either', "wanted.split(',').every(single)", "wanted.split(',').some(single)"],
    ['Total-Count counts the page', "'Total-Count': String(found.length)", "'Total-Count': String(data.length)"],
    ['250 cards come by default', 'params, 100)', 'params, 250)'],
    ['a Mega Evolution says Stage 2', "subtypes.includes('MEGA') ? 'MEGA' : ", ''],
    ['an error looks like one of version 2', "{ status: 404, error: 'Not Found' }", "{ error: { message: 'Not Found', code: 404 } }"],
    ['fields without anything in them are sent', ' || (Array.isArray(value) && value.length === 0)', ''],
    ['half pages are possible', 'Math.trunc(Number(params.get(name)) || usual)', '(Number(params.get(name)) || usual)'],
    ['half a card means the usual number', 'Math.trunc(Number(params.get(name)) || usual)', '(Math.trunc(Number(params.get(name))) || usual)'],
  ]),
  ...inFile('metrics', [
    ['a search that one person made is kept', 'const ENOUGH = 3', 'const ENOUGH = 1'],
    ['a read-only disk stops the server', '    async load(): Promise<void> {\n', "    async load(): Promise<void> {\n      await (await import('node:fs/promises')).mkdir(folder, { recursive: true })\n"],
  ]),
]

const root = fileURLToPath(new URL('..', import.meta.url))
/** These are about the scripts and the way to the live server, which have no faults here. */
const OTHERS = /^(contract|corrections|deploy|fill-gaps|front|mapping|oracle|shops|start|sync|tcgdex|tcgplayer|update|watch)\./
/** Asked first, because they most likely notice. The order only saves time: in the end every test has its say. */
const FIRST: Record<string, string[]> = {
  prices: ['api', 'prices', 'downloads', 'collect'], collect: ['prices', 'downloads', 'reliability'], history: ['history', 'history-damage'], limit: ['limiter', 'limits'], answers: ['answers'], http: ['settings', 'server'], server: ['server', 'limits', 'reliability', 'downloads'], metrics: ['metrics', 'reliability'],
}
/** These start servers and measure time, so on a busy computer one can fail by chance. Only what fails twice counts as noticed. */
const TIMED = ['downloads', 'history-damage', 'limits', 'reliability', 'server'].map((name) => `${name}.test.ts`)
const USUAL = ['api', 'v1', 'compat', 'lookup', 'japanese', 'data']
const tests = (await readdir(join(root, 'test'))).filter((name) => name.endsWith('.test.ts') && !OTHERS.test(name))

const wanted = process.argv.slice(2).join(' ').toLowerCase()
const chosen = FAULTS.filter(({ file, what }) => `${file} ${what}`.toLowerCase().includes(wanted))
if (!chosen.length) throw new Error(`No fault has "${wanted}" in its description`)
const sources = new Map(await Promise.all([...new Set(FAULTS.map(({ file }) => file))].map(async (file) => [file, (await readFile(join(root, file), 'utf8')).replaceAll('\r\n', '\n')] as const)))
const lost = chosen.filter(({ file, find }) => sources.get(file)!.split(find).length !== 2)
if (lost.length) throw new Error(`The code has changed, so these faults need a new place, where "find" is there exactly once:\n${lost.map(({ file, what }) => `${file}: ${what}`).join('\n')}`)

/** Everything git knows or would know, and the cards. */
async function copyProject(): Promise<string> {
  const folder = await mkdtemp(join(tmpdir(), 'openptcg-faults-'))
  const files = execFileSync('git', ['ls-files', '-co', '--exclude-standard', '-z'], { cwd: root, encoding: 'utf8', maxBuffer: 50 * 1024 * 1024 }).split('\0').filter(Boolean)
  for (const name of [...files, 'data/base.json']) {
    await mkdir(dirname(join(folder, name)), { recursive: true })
    // A file that was deleted but not committed is still in the list.
    await cp(join(root, name), join(folder, name)).catch((error: NodeJS.ErrnoException) => { if (error.code !== 'ENOENT') throw error })
  }
  await symlink(join(root, 'node_modules'), join(folder, 'node_modules'), 'junction')
  return folder
}

const LONGEST = 240_000
/** Runs tests until the first one fails. Returns what noticed the fault, or undefined when all passed. */
const firstFailure = (folder: string, args: string[]) => new Promise<string | undefined>((resolve) => {
  const windows = process.platform === 'win32'
  // The tests start servers of their own, and those have to go too.
  const child = spawn(process.execPath, args, { cwd: folder, detached: !windows, windowsHide: true })
  const end = () => { if (windows) spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F']); else try { process.kill(-child.pid!, 'SIGKILL') } catch { /* it has just ended */ } }
  let said = '', found: string | undefined
  const notice = (what: string) => { if (found === undefined) { found = what; end() } }
  const patience = setTimeout(() => notice('the tests never end'), LONGEST)
  for (const stream of [child.stdout, child.stderr]) stream.on('data', (chunk) => {
    said += chunk
    const failed = /^\s*✖ (?!failing tests)(.+?)(?: \([\d.]+ms\))?\r?$/m.exec(said)?.[1]
    if (failed) notice(failed)
  })
  child.on('close', (code) => { clearTimeout(patience); resolve(found ?? (code === 0 ? undefined : 'the server does not start')) })
})

async function noticedBy(folder: string, file: string): Promise<string | undefined> {
  const first = (FIRST[file.replace(/^src\/|\.ts$/g, '')] ?? USUAL).map((name) => `${name}.test.ts`).filter((name) => tests.includes(name))
  const run = async (names: string[]) => {
    const args = ['--test', '--test-reporter=spec', '--test-concurrency=2', ...names.map((name) => `test/${name}`)]
    const by = await firstFailure(folder, args)
    return by !== undefined && names.some((name) => TIMED.includes(name)) ? firstFailure(folder, args) : by
  }
  return await run(first) ?? await firstFailure(folder, ['scripts/e2e.ts']) ?? await run(tests.filter((name) => !first.includes(name)))
}

const side = Math.max(1, Math.min(4, Math.floor(availableParallelism() / 4), Math.floor(freemem() / 1.2e9), chosen.length))
console.log(`${chosen.length} faults, ${side} at a time.`)
const started = performance.now(), slipped: Fault[] = []
/** The first job has no fault. If a test fails there, the others say nothing. */
const queue: (Fault | undefined)[] = [undefined, ...chosen]
let broken: string | undefined
await Promise.all(Array.from({ length: side }, async () => {
  const folder = await copyProject()
  try {
    while (queue.length && broken === undefined) {
      const fault = queue.shift()
      if (!fault) { broken = await noticedBy(folder, 'src/app.ts'); continue }
      const { file, what, find, put, harmless } = fault
      await writeFile(join(folder, file), sources.get(file)!.replace(find, () => put))
      const by = await noticedBy(folder, file)
      await writeFile(join(folder, file), sources.get(file)!)
      if (by === undefined && !harmless) slipped.push(fault)
      console.log(`${by !== undefined ? 'noticed ' : harmless ? 'harmless' : 'MISSED  '} ${file.slice(4, -3)}: ${what}${by !== undefined ? `  <- ${by}` : harmless ? `, because ${harmless}` : ''}`)
    }
  } finally {
    await rm(folder, { recursive: true, force: true, maxRetries: 5 })
  }
}))
const took = `${Math.round((performance.now() - started) / 1000)} s`
if (broken !== undefined) { console.error(`Without any fault this fails too, so nothing can be said: ${broken}`); process.exitCode = 1 }
else if (slipped.length) { console.error(`\n${slipped.length} of ${chosen.length} faults slipped through (${took}):\n${slipped.map(({ file, what }) => `${file}: ${what}`).join('\n')}`); process.exitCode = 1 }
else console.log(`\nThe tests noticed every fault that matters (${took}).`)
