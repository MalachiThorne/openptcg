/**
 * Writes what today's code reads in a search, for internal/search to compare with. The Go tests run it by themselves, and nothing of it is kept in git: it is 14 MB and always the same.
 * Usage: node scripts/golden/searches.ts          prints 50,000 made-up searches, each with its tree or with why it is refused
 *        node scripts/golden/searches.ts speed    how long Node needs to read them, to compare with: go test -run xxx -bench Parse ./internal/search
 */
import { parseQuery, QueryError } from '../../src/query.ts'

/** The same numbers each time, so that a difference can be looked at again. */
let seed = 20270102
const below = (end: number) => (seed = (seed * 48271) % 2147483647) % end
const pick = <T>(list: readonly T[]): T => list[below(list.length)]!
const chance = (percent: number) => below(100) < percent

const FIELDS = ['name', 'set.id', 'hp', 'types', 'attacks.name', 'nationalPokedexNumbers', 'a_1.B2', 'set.releaseDate', 'set.updatedAt', 'RELEASEDATE', 'tcgplayer.updatedat', 'notreleaseDate', 'releaseDate.x']
const BROKEN_FIELDS = ['', '.', 'a.', '.a', 'a..b', 'naïve', 'a-b', 'a b', '名前']
const WORDS = ['pikachu', 'Pokémon', 'mr.', '*', 'charm*', 'pikach?', 'N', 'ex', '60', '-5', '1.5', '0x10', 'sv3-125', "Farfetch’d", 'ΟΔΟΣ', 'ロケット団', 'ガ', 'か\u3099', '😀', 'or', 'AND', 'not', 'OR', 'TO', 'to', '>5', '!x', '+a', 'a:b', 'a/b', '=', '\uFEFF', '\u0085', 'ｱ']
const DATES = ['2020', '2020/08', '2020-08-14', '2020/08/14', '2020/8/1', '20', '2020/08/14t09:35', '2020-08-14T09:35:00', '2020/08/14 09:35:00', '2020/08/14 09:35:0', '２０２０', '2020/', '*', 'x', '']
const SPACES = [' ', ' ', ' ', '  ', '\t', '\n', '\u00a0', '\u3000', '\uFEFF']
const space = () => (chance(70) ? '' : pick(SPACES))
const quoted = (text: string) => `"${text.replace(/(["\\])/g, '\\$1')}"`
const bare = (text: string) => text.replace(/([\s()"[\]{}\\])/g, '\\$1')
const value = (words: readonly string[]) => { const text = pick(words); return chance(25) ? quoted(chance(30) ? `${text} ${pick(words)}` : text) : chance(5) ? `\\${text}` : bare(text) }

function term(depth: number, inField: boolean): string {
  const before = chance(8) ? pick(['-', 'NOT ', 'not ', 'NOT(', '+', '!', '--', '- ', '+!', '!-', 'NOT -']) : ''
  const close = before === 'NOT(' ? ')' : ''
  if (depth > 0 && chance(20)) return `${before}(${space()}${either(depth - 1, inField)}${space()})${close}`
  const field = chance(3) ? pick(BROKEN_FIELDS) : pick(FIELDS), words = /date/i.test(field) || chance(5) ? DATES : WORDS
  const name = inField && chance(80) ? '' : `${field}:${space()}`
  const what = below(20)
  const match = what < 11 ? value(words)
    : what < 14 ? `${pick(['[', '{'])}${space()}${value(words)}${pick(SPACES)}TO${pick(SPACES)}${value(words)}${space()}${pick([']', '}'])}`
      : what < 17 ? `${pick(['>', '>=', '<', '<='])}${space()}${value(words)}`
        : depth > 0 ? `(${either(depth - 1, true)})` : value(words)
  return before + name + match + close
}
function either(depth: number, inField: boolean): string {
  let text = term(depth, inField)
  for (let more = pick([0, 0, 0, 1, 1, 2, 3]); more > 0; more--) text += `${pick(SPACES)}${pick(['', '', '', 'AND ', 'and ', 'OR ', 'OR ', 'or ', 'Or', 'AND'])}${term(depth, inField)}`
  return text
}
/** Brackets and NOTs around one condition, close to as deep as is allowed. */
function deep(): string {
  let text = 'name:mew', levels = 45 + below(10)
  for (; levels > 0; levels--) text = pick([`(${text})`, `-${text}`, `NOT ${text}`, `(${text}) `])
  return text
}
function search(): string {
  if (chance(2)) return deep()
  let text = either(3, false)
  // Some are broken, because what counts as broken has to be the same too.
  if (chance(8)) text = text.slice(0, below(text.length + 1))
  for (let more = chance(12) ? 1 + below(3) : 0; more > 0; more--) {
    const at = below(text.length + 1)
    text = text.slice(0, at) + pick(['(', ')', '"', '[', ']', '{', '}', ':', '\\', '*', '-', '!', '+', '>', '<', '=', '.', ' ', '\u3000', 'é', 'OR', ' TO ']) + text.slice(at + below(2))
  }
  return text.toWellFormed()
}
/** One for each way to go through parseQuery that luck may miss. */
const CHOSEN = ['', ' ', '*', '*:*', ':', 'name', 'name:', 'name: ', 'name:""', 'name:"', 'name:\\', 'name:a\\', 'name:"a\\', 'name:"\\"', 'name:\\*', 'hp:[\\* TO "*"]', 'hp:[* TO *]', 'hp:[*\u0301 TO 5]', 'hp:{* TO *}', 'hp:[1 TO 2', 'hp:[1 TO]', 'hp:[1 to 2]', 'hp:[1TO 2]',
  'hp:[1 TO 2}', 'hp:[ TO 2]', 'hp:["" TO ""]', 'hp:>', 'hp:>*', 'hp:>==5', 'hp:> = 5', 'hp:=5', 'name:a OR', 'name:a OR ', 'name:a AND', 'name:a AND ', 'OR name:a', 'AND name:a', 'NOT', 'NOT ', '-', '+', '!', 'NOT name:a', 'NOTname:a', 'not(name:a)', 'name:a OR(name:b)',
  'name:a)', '(name:a', '()', 'name:()', 'name:(a)', 'name:(a hp:5 b)', 'name:(a OR(b))', '!name:(a b)', '!(name:a)', 'name:(!a)', 'name:"a"hp:5', 'name:a"b"', 'name:a(hp:5)', 'releaseDate:2020/1/1', 'releaseDate:[2020/1/1 TO *]', 'releaseDate:>2020/1', 'releaseDate:[2020 TO x',
  `${'('.repeat(50)}name:a${')'.repeat(50)}`, `${'('.repeat(51)}name:a${')'.repeat(51)}`, `${'-'.repeat(50)}name:a`, `${'-'.repeat(51)}name:a`, `${'-('.repeat(25)}name:a${')'.repeat(25)}`, `${'-('.repeat(26)}name:a${')'.repeat(26)}`, '(name:a) '.repeat(60), '-name:a '.repeat(60), 'name:a NOT name:b '.repeat(60), 'hp:["1"TO 2]', 'hp:["1" TO"2"]', '😀 name:a', 'name:😀 )', Array(500).fill('id:sv3-125').join(' OR ')]
const SEARCHES = [...CHOSEN, ...Array.from({ length: 50_000 - CHOSEN.length }, search)]

function read(text: string): unknown {
  try { return parseQuery(text) } catch (error) {
    if (!(error instanceof QueryError)) throw error
    return { refused: error.message }
  }
}
/** parseQuery makes the two parts of an end now in this order and now in the other, which means nothing. */
const tidy = (_: string, part: unknown) => (part && typeof part === 'object' && 'inclusive' in part && 'value' in part ? { inclusive: part.inclusive, value: part.value } : part)
if (process.argv[2] === 'speed') {
  for (let round = 1; round <= 8; round++) {
    const started = performance.now()
    for (const text of SEARCHES) read(text)
    console.log(`Round ${round}: ${(performance.now() - started).toFixed(1)} ms for ${SEARCHES.length} searches`)
  }
} else process.stdout.write(SEARCHES.map((text) => JSON.stringify([text, read(text)], tidy)).join('\n') + '\n')
