/** What scripts/compare.ts asks: everything there is, made-up searches, and a fixed list with a question for every branch in src/ and every trap in docs/go/migration.md. */
import { METHODS } from 'node:http'
import { api, exampleOf, paths, resolved } from '../e2e/contract.ts'

/** A proper request, or bytes that no proper app would send, sent as they are. `name` is what the lists show. In a header, {etag} stands for the ETag that the same server has just given for this address, and {tag} for the same without its W/. */
export type Question = { name: string } & ({ kind: 'usual'; method: string; path: string; headers: Record<string, string | string[]> } | { kind: 'raw'; bytes: Buffer; /** Closing the connection without a word is an answer too. */ maySayNothing?: true })
export type Usual = Extract<Question, { kind: 'usual' }>

export const usual = (path: string, method = 'GET', headers: Record<string, string | string[]> = {}): Usual =>
  ({ kind: 'usual', method, path, headers, name: `${method} ${path}${Object.entries(headers).map(([name, value]) => ` with ${name}: ${[value].flat().join(' and ')}`).join('')}` })

/** The same numbers each time, so that a difference can be looked at again. */
function dice(seed: number) {
  const below = (end: number) => (seed = (seed * 48271) % 2147483647) % end
  return { below, pick: <T>(list: readonly T[]): T => list[below(list.length)]!, chance: (percent: number) => below(100) < percent }
}
type Dice = ReturnType<typeof dice>
type Item = Record<string, unknown>

/** How many items have each value of a field. An item with several is sorted by its first. */
type Counts = Map<string, number>
/** Every field of these items with the values it has, also fields inside others, such as "attacks.damage". `texts` are the fields that have text and not numbers. */
function fieldsOf(items: readonly Item[]): { fields: Map<string, string[]>; texts: Set<string>; counts: Map<string, Counts> } {
  const fields = new Map<string, Set<string>>(), texts = new Set<string>(), counts = new Map<string, Counts>()
  for (const item of items) {
    const counted = new Set<string>()
    const walk = (value: unknown, path: string) => {
      if (Array.isArray(value)) { for (const entry of value) walk(entry, path); return }
      if (path) { let values = fields.get(path); if (!values) fields.set(path, (values = new Set())); if (value !== null && typeof value !== 'object') values.add(String(value)); if (typeof value === 'string') texts.add(path) }
      if (value && typeof value === 'object') { for (const [name, inner] of Object.entries(value)) walk(inner, path ? `${path}.${name}` : name); return }
      if (value === null || counted.has(path)) return
      counted.add(path)
      const own = counts.get(path) ?? new Map<string, number>()
      counts.set(path, own.set(String(value), (own.get(String(value)) ?? 0) + 1))
    }
    walk(item, '')
  }
  return { fields: new Map([...fields].map(([name, values]) => [name, [...values]])), texts, counts }
}

const PAGE = 250, collator = new Intl.Collator('en', { numeric: true, sensitivity: 'base' })
/** The pages of a sorted list on which one value ends and the next begins, and the one where the items without a value begin. Only there can two values have changed places: on all others every item says the same. */
function pagesWithOrder(counts: Counts, items: number): number[] {
  const pages = new Set<number>()
  let before = 0
  for (const [, count] of [...counts].sort(([a], [b]) => collator.compare(a, b))) {
    before += count
    for (const at of [before, before + 1]) if (at <= items) pages.add(Math.ceil(at / PAGE))
  }
  return [...pages]
}

const quoted = (text: string) => `"${text.replace(/(["\\])/g, '\\$1')}"`
/** The same word as other people would type it: in other capitals, without its accents, or with accents that are characters of their own. */
const respelled = (text: string, { pick }: Dice) => pick([text.toUpperCase(), text.toLowerCase(), text.normalize('NFD').replace(/\p{M}/gu, ''), text.normalize('NFD'), text.normalize('NFKC'), text.replaceAll("'", '’')])
const bare = (text: string) => text.replace(/([\s()"[\]{}\\])/g, '\\$1')
/** What people search for most. Half of the made-up searches use these, the others any field. */
const POPULAR = ['name', 'set.id', 'set.name', 'types', 'subtypes', 'supertype', 'rarity', 'hp', 'number', 'artist', 'nationalPokedexNumbers', 'attacks.name', 'set.releaseDate']
const STRANGE = ['toString', '__proto__', 'constructor.name', 'nothing', 'name.length', 'set', 'attacks', 'Name']

/** One condition, such as `hp:[60 TO 120]`, made from what the cards really say. */
function condition(fields: Map<string, string[]>, names: readonly string[], luck: Dice): string {
  const { below, pick, chance } = luck
  const field = chance(3) ? pick(STRANGE) : pick(chance(50) ? names.filter((name) => POPULAR.includes(name)) : names)
  const values = fields.get(field)?.length ? fields.get(field)! : ['mew', '1']
  /** Words with accents are rare on cards, so they are looked for, or hardly any search would have one. */
  const unusual = chance(15) ? values.filter((text) => /[^\x00-\x7F]/.test(text)) : []
  const value = () => { const text = pick(unusual.length ? unusual : values).slice(0, 60); return chance(20) ? respelled(text, luck) : text }, word = () => pick(value().split(/\s+/)) || 'mew'
  const at = (text: string) => below(text.length) + 1
  const end = () => (chance(20) ? '*' : chance(50) ? quoted(value()) : bare(word()))
  return [
    () => `${field}:${bare(word())}`, () => `${field}:${quoted(value())}`, () => `!${field}:${quoted(value())}`,
    () => { const text = word(); return `${field}:${bare(text.slice(0, at(text)))}*` }, () => `${field}:*${bare(word().slice(-3))}`,
    () => { const text = word(), cut = at(text); return `${field}:${bare(text.slice(0, cut - 1))}?${bare(text.slice(cut))}` },
    () => `${field}:${pick(['[', '{'])}${end()} TO ${end()}${pick([']', '}'])}`, () => `${field}:${pick(['>', '>=', '<', '<='])}${bare(word())}`,
    () => `${field}:(${bare(word())} OR ${quoted(value())})`,
  ][below(9)]!()
}
function madeUpSearch(fields: Map<string, string[]>, names: readonly string[], luck: Dice): string {
  const { below, pick, chance } = luck
  let search = condition(fields, names, luck)
  for (let more = pick([0, 0, 1, 1, 2, 3]); more > 0; more--) {
    const next = `${chance(15) ? pick(['-', 'NOT ']) : ''}${condition(fields, names, luck)}`
    search = chance(20) ? `(${search}) ${pick(['AND', 'OR'])} ${next}` : `${search}${pick([' ', ' AND ', ' OR '])}${next}`
  }
  // Some are broken, because what counts as broken has to be the same too.
  if (chance(8)) search = search.slice(0, below(search.length + 1))
  if (chance(5)) { const at = below(search.length + 1); search = search.slice(0, at) + pick(['(', ')', '"', '[', ']', ':', '\\', '*', '-', '!', '　', '\uFEFF', 'é', 'バ']) + search.slice(at) }
  return search
}
/** Small, because every card is also compared on its own, and writing whole cards is most of the work of a search. */
const PAGE_SIZES = ['1', '2', '5', '10', '20'], ODD_NUMBERS = ['0', '-1', '', 'x', '1.5', '1e1', '0x10', ' 2', '9999', '9007199254740993']

/** One address with a made-up search, sorting, page and choice of fields. */
function madeUp(prefix: string, fields: Map<string, string[]>, names: readonly string[], luck: Dice): string {
  const { below, pick, chance } = luck, params: [string, string][] = []
  /** Spaces are written in two ways, %20 and +. */
  const addressOf = (all: [string, string][]) => `${prefix}?${all.map(([name, value]) => `${name}=${chance(20) ? new URLSearchParams([['', value]]).toString().slice(1) : encodeURIComponent(value)}`).join('&')}`
  // Half of them look only in one set. The server finds that set at once, and otherwise reads all cards, which would be nearly all the time of a comparison.
  const inSet = fields.has('set.id') && chance(50) ? `set.id:${bare(pick(fields.get('set.id')!))} ` : ''
  if (chance(95)) params.push(['q', inSet + madeUpSearch(fields, names, luck)])
  if (chance(35)) params.push(['orderBy', Array.from({ length: pick([1, 1, 2, 3]) }, () => pick(['', '', '-', '+']) + (chance(3) ? pick(STRANGE) : pick(names))).join(pick([',', ',', ', ']))])
  // Only the IDs, but of many cards: that shows best what was found and in which order.
  if (chance(60)) return addressOf([...params, ['select', 'id'], ['pageSize', '250']])
  if (chance(50)) params.push(['select', Array.from({ length: 1 + below(4) }, () => (chance(5) ? pick(STRANGE) : pick(names))).join(',')])
  if (chance(20)) params.push(['page', chance(10) ? pick(ODD_NUMBERS) : String(1 + below(4))])
  params.push(['pageSize', chance(5) ? pick(ODD_NUMBERS) : pick(PAGE_SIZES)])
  return addressOf(params)
}
/** The older addresses have a parameter for each field instead of a search language. */
function madeUpV1(name: string, fields: Map<string, string[]>, { below, pick, chance }: Dice): string {
  const all = [...fields.keys()].filter((field) => !field.includes('.')), special = ['contains', 'attackDamage', 'attackCost', 'attackName', 'attackText', 'abilityName', 'abilityText', 'abilityType']
  const params = Array.from({ length: pick([1, 1, 2, 3]) }, () => {
    const field = name === 'cards' && chance(25) ? pick(special) : pick(all), values = fields.get(field)?.length ? fields.get(field)! : ['30', 'Fire', 'coin', 'text']
    const value = () => (chance(15) ? pick(['gte', 'gt', 'lte', 'lt']) + below(200) : pick(values).slice(0, chance(50) ? 5 : 60))
    return [field, chance(20) ? value() + pick(['|', ',']) + value() : value()]
  })
  if (chance(20)) params.push(['page', chance(10) ? pick(ODD_NUMBERS) : String(1 + below(4))])
  params.push(['pageSize', chance(5) ? pick(ODD_NUMBERS) : pick(PAGE_SIZES)])
  return `/v1/${name}?${new URLSearchParams(params)}`
}

/** Pieces of addresses that programs read in different ways, from docs/go/experiments/address/js.mjs. */
const PIECES = ['/', '/', '//', '.', '..', '%2e', '%2E', '%2f', '%5C', '\\', '?', '&', '&', '=', '=', '+', ';', '#', '%', '%zz', '%4', 'a', 'v2', 'cards', 'q', 'é', 'Ã', '%C3%A9', '%C3', '%E3%81', '%E3%81%82', '%F0%9F%98%80', '%ED%A0%80', '%C0%AF', '%EF%BB%BF', '%00', '%0A', '%20', ':', '*', '"', "'", '<', '{', '|', '^', '`', '[', '~', '%25', '%2B', '%26', '%3D', '-', '1']
const STARTS = ['/v2/cards/base1-4', '/v2/cards?pageSize=2&q=name:mew', '/v2/sets', '/v1/cards?pageSize=2&name=mew', '/v1/sets/base1', '/ja/v2/sets', '/v2', '/', '/health', '/prices/tcgplayer/base1-4']
const oddAddress = ({ below, pick }: Dice) => pick(STARTS) + Array.from({ length: 1 + below(5) }, () => pick(PIECES)).join('')

/** Requests that a web server may answer before our own code sees them. The first 28 are from docs/go/experiments/http/ask.mjs. */
// What only one of the two servers answers asks for /nothing, so that scripts/compare-accepted.txt can name both answers in full without the text of a card.
function rawQuestions(): Question[] {
  const get = (address: string, more = '', method = 'GET', last = 'Connection: close\r\n') => `${method} ${address} HTTP/1.1\r\nHost: x\r\n${more}${last}\r\n`, card = '/v2/cards/base1-4'
  return Object.entries({
    'one card': get(card), 'double slashes, slash at the end': get('/v2//cards/base1-4/'), 'dot segments': get('/x/../v2/cards/base1-4'), 'an escaped letter': get('/v2/cards/base1%2D4'),
    'an escaped slash in an ID': get('/v2/cards/a%2Fb'), 'a lone % in the path': get('/v2/cards/100%'), 'a lone % in q': get('/v2/cards?q=name:%&pageSize=1'), 'a semicolon in q': get('/v2/cards?q=name:mew;x&pageSize=1'),
    'bad UTF-8 in the path': get('/v2/cards/%FF'), 'raw é in q': get('/v2/cards?q=name:pokédex&pageSize=1&select=id'), backslash: get('/v2\\cards\\base1-4'), 'the address //': get('//'), 'a full address': get(`http://x${card}`),
    HEAD: get(card, '', 'HEAD'), OPTIONS: get('/v2/cards', '', 'OPTIONS'), POST: get('/v2/cards', '', 'POST'), 'POST elsewhere': get('/nothing', '', 'POST'), 'an unknown method': get('/v2/cards', '', 'FOO'),
    'unknown address': get('/nothing'), 'no Host': 'GET /v2/types HTTP/1.1\r\nConnection: close\r\n\r\n', 'HTTP/1.0': `GET ${card} HTTP/1.0\r\n\r\n`, 'not HTTP': 'hello\r\n\r\n', 'a bad header': get('/v2/types', 'a b: c\r\n'),
    '15 KB address': get(`/v2/cards?q=${'a'.repeat(15000)}`), '17 KB address': get(`/v2/cards?q=${'a'.repeat(17000)}`), '40 KB header': get('/v2/types', `X-A: ${'a'.repeat(40000)}\r\n`),
    'GET with a body': `${get(card, 'Content-Length: 3\r\n')}abc`, 'space in the address': get('/v2/cards?q=name:mr mime'),
    'the address ///': get('///'), 'the address *': get('*', '', 'OPTIONS'), 'no slash in front': get('v2/types'), 'a full address that is broken': get('http://[x/v2/types'), 'a full address with https': get(`https://x${card}`), 'a full address without a path': get('http://x'), 'a # in the address': get('/v2/types#x'), 'nothing as address': 'GET  HTTP/1.1\r\nHost: x\r\n\r\n',
    'a method in small letters': get(card, '', 'get'), 'CONNECT to an address of ours': get(card, '', 'CONNECT'), 'HTTP/1.0 that wants to stay': `GET ${card} HTTP/1.0\r\nConnection: keep-alive\r\n\r\n`, 'HTTP/1.2': get(card).replace('/1.1', '/1.2'), 'HTTP/2.0': get('/nothing').replace('/1.1', '/2.0'), 'HTTP/0.9': 'GET /nothing\r\n\r\n',
    'two Hosts': get('/nothing', 'Host: y\r\n'), 'an empty Host': get(card).replace('Host: x', 'Host:'), 'a strange Host': get('/nothing').replace('Host: x', 'Host: a/b c'), 'only line feeds': get(card).replaceAll('\r', ''), 'empty lines in front': `\r\n\r\n${get(card)}`, 'a header over two lines': get(card, 'X-A: 1\r\n 2\r\n'), 'a header without a name': get(card, ': 1\r\n'), 'a zero byte in a header': get(card, 'X-A: a\0b\r\n'),
    'br, then gzip in a second header': get('/v2/sets', 'Accept-Encoding: br\r\nAccept-Encoding: gzip\r\n'), 'no gzip in a second header': get('/v2/sets', 'Accept-Encoding: br\r\nAccept-Encoding: gzip;q=0\r\n'), 'If-None-Match twice': get(card, 'If-None-Match: "a"\r\nIf-None-Match: *\r\n'), 'a wish to change to WebSocket': get(card, 'Upgrade: websocket\r\n', 'GET', 'Connection: Upgrade, close\r\n'), 'a wish to change to HTTP/2': get(card, 'Upgrade: h2c\r\nHTTP2-Settings: AAMAAABk\r\n', 'GET', 'Connection: Upgrade, HTTP2-Settings, close\r\n'),
    'POST with a body': `${get('/v2/cards', 'Content-Length: 2\r\n', 'POST')}{}`, 'POST in pieces': `${get('/v2/cards', 'Transfer-Encoding: chunked\r\n', 'POST')}2\r\n{}\r\n0\r\n\r\n`, 'two lengths': `${get(card, 'Content-Length: 3\r\nContent-Length: 4\r\n')}abcd`, 'a length and pieces': `${get(card, 'Content-Length: 3\r\nTransfer-Encoding: chunked\r\n')}0\r\n\r\n`, 'a length that is no number': get(card, 'Content-Length: x\r\n'), 'asks before it sends its body': `${get('/v2/cards', 'Expect: 100-continue\r\nContent-Length: 2\r\n', 'POST')}{}`, 'expects something unknown': get(card, 'Expect: wonders\r\n'),
    'three questions at once': get('/v2/types', '', 'GET', '') + get('/v2/cards/none', '', 'HEAD', '') + get(card), 'ten questions at once': get('/v2/types', '', 'GET', '').repeat(9) + get('/v2/types'), 'a good question, then nonsense': `${get('/v2/types', '', 'GET', '')}hello\r\n\r\n`, 'a connection that stays': get('/v2/types', '', 'GET', ''),
  }).map(([name, text]) => ({ kind: 'raw', name: `raw request "${name}"`, bytes: Buffer.from(text), ...(name.startsWith('CONNECT') && { maySayNothing: true }) }))
}

/** How a visitor may write a number, and what two languages read differently. The first 39 are from docs/go/experiments/jsonx/js.mjs. */
const NUMBERS = ['', ' ', '1', '01', '+5', '-5', '1e2', '1e', '.5', '5.', '.', '0x10', '0x', '0b11', '0o17', '0xg', '1_000', 'inf', 'infinity', 'Infinity', '-Infinity', '+Infinity', 'nan', 'NaN', ' 7 ', '\u00a07', '\ufeff7', '\u00857', '1e400', '-0', '0x1p4', '١', '１', '1,5', '1e-400', '-0x10', '00', '1 2', '1\n',
  '0', '0x78', '1_0', '2.5', '60', '250', '251', '1000', '1001', '99999', '9007199254740991', '9007199254740992', '9'.repeat(400)]
/** Spaces that are one in some languages and not in others. */
const SPACES = ['\t', '\n', '\v', '\f', '\r', '\u0085', '\u00a0', '\u1680', '\u180e', '\u2003', '\u200b', '\u2028', '\u2029', '\u202f', '\u205f', '\u3000', '\ufeff']
const nested = (open: string, times: number, inside: string, close: string) => open.repeat(times) + inside + close.repeat(times)

/** One for each way a search can be read. They ask for the IDs only. */
const SEARCHES = [
  // All of them, and nothing.
  '', ' ', '*', '*:*', ' * ', ' *:* ', '**', '*:', ':*', '*:x', '\ufeff*', '\u0085*',
  // Words: accents, capitals, kinds of quotes, other scripts, and letters that change their length or look.
  'name:pokedex', 'name:Pokédex', 'name:POKÉDEX', 'name:poke\u0301dex', "name:farfetch'd", 'name:farfetch’d', 'name:farfetch‘d', 'name:"farfetch‘d"', 'name:farfetch`d', 'attacks.name:"stick ‘n‘ draw"', 'attacks.name:"hide ‘n’ sneak"', "name:‘n's", 'name:ｍｅｗ', 'name:ΣΑΣ', 'name:Σ', 'name:İ', 'name:ß', 'name:SS', 'name:ﬁ', 'name:😀', 'name:?😀', 'name:\u3099', 'name:\u0301', 'name:δ', 'name:"Δ"', 'name:♀', 'name:é*', 'name:Œ', 'name:ı',
  'name:venusaur-ex', 'name:"venusaur ex"', 'name:"Venusaur-EX"', '!name:venusaur-ex', 'name:ho-oh', 'name:"ho oh"', 'name:charizard', 'name:char', 'name:"dark charizard"', 'name:"charizard dark"', 'name:dark\\ charizard', 'name:mr.', 'name:mr', 'name:"mr. mime"', 'name:type:', 'name:25', 'attacks.text:"flip a coin. if heads"', 'rules:"prize cards"',
  // Nothing that is a word.
  'name:""', '!name:""', 'name:-', 'name:"-"', 'name:"!"', 'name:","', 'attacks.damage:""', '!attacks.damage:""', 'attacks.damage:"+"', 'attacks.damage:"×"', 'attacks.damage:30+', 'attacks.damage:"30×"', 'name:" "', 'attacks.text:""', 'name:"é\u0301"',
  // Exactly.
  '!name:charizard', '!name:"Charizard"', '!name:CHARIZARD', '!name:"char*"', '!name:char*', '!name:?ew', '!hp:120', '!id:base1-4', '!name:*', '!subtypes:"Stage 2"', '!name:(mew OR mewtwo)', '!(name:mew)', '! name:mew', '!name: mew', 'name:!mew', '!!name:mew', '!mew', '!hp:[60 TO 70]', '!hp:>300',
  // * and ?
  'name:*', 'name:?', 'name:??', 'name:???', 'name:*a*', 'name:a**b', 'name:**', 'name:char*d', 'name:*zard', 'name:c?arizard', 'name:mew?', 'name:mew*', 'name:"*"', 'name:"dark char*"', 'name:"dark*rd"', 'name:\\*', 'name:\\?', 'number:TG*', 'number:?', 'hp:1?0', 'set.releaseDate:2020*', 'nationalPokedexNumbers:2?', 'nothing:*', 'evolvesTo:*', 'types:f*e', 'attacks.cost:*r*', 'name:*ab*ab*',
  // And, or, not.
  'name:mew name:ex', 'name:mew AND name:ex', 'name:mew and name:ex', 'name:mew And name:ex', 'name:mew OR name:abra', 'name:mew or name:abra', 'name:mew Or name:abra', 'name:mew oR name:abra', 'name:mew NOT name:ex', 'name:mew not name:ex', 'name:mew -name:ex', 'name:mew +name:ex', '+name:mew', '-name:mew', 'NOT name:mew', 'not name:mew', '--name:mew', '- name:mew', '+ name:mew', '+-name:mew', '-+name:mew', 'NOT NOT name:mew', 'NOT -name:mew', 'NOT(name:mew)', 'not(name:mew)', 'NOTname:mew',
  'name:mew OR(name:abra)', 'name:mew or(name:abra)', 'name:mew ORname:abra', 'name:mew AND(name:ex)', 'name:mew ANDname:ex', 'OR name:mew', 'AND name:mew', 'name:mew OR', 'name:mew AND', 'name:mew NOT', 'name:mew OR ', 'name:mew AND ', 'name:mew AND AND name:ex', 'name:mew AND OR name:ex', 'name:mew OR OR name:ex', 'name:mew OR AND name:ex', 'name:mew OR NOT types:fire', 'name:mew OR -types:fire', 'name:mew AND NOT name:ex', ...['OR', 'or', 'AND', 'NOT'].flatMap((word) => ['\u3000', '\u00a0', '\ufeff', '\u0085'].map((space) => `name:mew ${word}${space}name:ex`)), 'name:or', 'name:and', 'name:OR', 'name:not', 'or:x',
  'types:fire hp:120 OR name:mew', 'types:fire OR hp:120 name:mew', 'types:fire OR hp:>300 OR name:mew', '(types:fire OR types:water) hp:>200', 'types:fire (hp:120 OR (rarity:rare name:charizard))', '-(types:fire OR supertype:trainer)', 'name:mew(types:psychic)', '(name:mew)(types:psychic)', '(name:mew)types:psychic',
  // Parts of one field, which the server looks up together.
  'id:base1-4 OR id:base1-5', 'id:base1-4 OR id:base1-4', Array.from({ length: 102 }, (_, i) => `id:base1-${i + 1}`).join(' OR '), 'name:"dark charizard" OR name:"dark raichu" OR name:mew', 'name:venusaur-ex OR name:mewtwo-ex', 'name:mew OR name:abr*', 'name:mew OR name:"-"', 'attacks.damage:30 OR attacks.damage:""', 'name:mew OR !name:abra', 'name:mew OR name:[a TO b]', 'name:mew OR (name:abra name:x)', 'supertype:pokémon OR supertype:trainer OR supertype:energy', 'subtypes:basic OR subtypes:"stage 1" OR subtypes:item OR types:fire OR types:water', 'nothing:x OR name:mew', 'artist:zzz OR rarity:zzz', 'name:zzz', 'name:zzz OR attacks.text:zzz',
  // Brackets, and how many of them.
  'name:(mew)', 'name:(mew OR abra)', 'name:(mew ex)', 'name:(mew AND ex)', 'name:(mew -ex)', 'name:(mew NOT ex)', 'name:(mew OR !"Abra")', 'name:("mew ex" OR abra)', 'hp:([10 TO 30] OR 120)', 'hp:(>300 OR <20)', 'name:(hp:60)', 'name:(mew hp:60)', 'name:(mew OR (abra OR (onix)))', '(name:mew)', '((name:mew))', '()', 'name:()', 'name:( )', '(', ')', '(name:mew', 'name:mew)', 'name:(mew', 'name:mew ()', '( name:mew )',
  nested('(', 40, 'name:mew', ')'), nested('(', 49, 'name:mew', ')'), nested('(', 50, 'name:mew', ')'), nested('(', 51, 'name:mew', ')'), nested('-', 50, 'name:mew', ''), nested('-', 51, 'name:mew', ''), nested('NOT ', 49, '(name:mew)', ''), nested('NOT ', 50, '(name:mew)', ''), `${nested('(', 30, 'name:mew', ')')} OR ${nested('(', 30, 'name:abra', ')')}`, Array(60).fill('(name:mew)').join(' '), Array(60).fill('-name:abra').join(' '), nested('name:(', 51, 'mew', ')'),
  // Field names.
  'name', 'mew', '"mew"', ':mew', 'name:', 'name: ', 'name :mew', 'name: mew', 'name.:mew', '.name:mew', 'set..id:base1', 'set.:base', 'na-me:mew', 'näme:mew', 'na_me:mew', 'Name:mew', 'NAME:mew', 'name:mew:ex', 'set.name:base', 'SET.NAME:base', 'set:base', 'set:"Base"', 'set.id.x:base1', 'name.length:3', 'name.0:m', 'types.0:fire', 'types.length:1', 'attacks.0.name:x', 'attacks:slash', 'abilities:"energy burn"', 'legalities:legal', 'legalities.standard:legal', 'legalities.standard:Legal legalities.expanded:legal', 'images:https*', 'images.small:https://images.pokemontcg.io/base1/4.png', 'weaknesses.value:×2', 'weaknesses:"×2"', 'ancientTrait.name:*', 'ancientTrait:*', 'constructor:x', 'constructor:*', 'toString:*', '__proto__:*', '__proto__.x:*', 'hasOwnProperty:*', 'tcgplayer:holofoil', 'tcgplayer.prices.holofoil.market:>100', 'cardmarket.prices.trendPrice:[100 TO *]', 'set.printedTotal:102', 'convertedRetreatCost:0', 'convertedRetreatCost:1.0', 'nationalPokedexNumbers:6', 'nationalPokedexNumbers:006', 'regulationMark:g', 'level:76', 'flavorText:*', 'evolvesFrom:charmeleon', 'evolvesTo:charizard', 'set.ptcgoCode:bs', 'set.series:base', 'retreatCost:colorless',
  // Quotes and \.
  '"', 'name:"', 'name:"mew', 'name:mew"', 'name:"mew" ex', 'name:"mew"name:ex', 'name:"mew""ex"', 'name:me"w"', 'name:"me\\w"', 'name:"m\\"w"', 'name:"mr\\nmime"', 'name:"mr\\tmime"', 'name:mr\\nmime', 'name:"mr\\u0020mime"', 'name:mew\\', 'name:"mew\\', 'name:"mew\\"', 'name:\\', 'name:\\\\', 'name:mr\\.\\ mime', 'name:\\(mew\\)', 'name:mew]', 'name:mew}', 'name:]', 'name:mew;x', 'name:mew&ex', 'name:<b>', "name:'mew'", 'name:mew\0',
  // Spaces.
  ...SPACES.flatMap((space) => [`name:mew${space}`, `${space}name:mew`, `name:${space}mew`, `name:mew${space}types:psychic`, `hp:[60${space}TO${space}70]`]), 'name:mew  types:psychic', 'flavorText:"\ufeff"',
  // Ranges.
  'hp:[60 TO 70]', 'hp:{60 TO 70}', 'hp:[60 TO 70}', 'hp:{60 TO 70]', 'hp:[70 TO 60]', 'hp:[60 TO 60]', 'hp:{60 TO 60}', 'hp:[* TO *]', 'hp:{* TO *}', 'nothing:[* TO *]', 'name:[* TO *]', 'rarity:{* TO *}', 'attacks.damage:[* TO *]', 'set.releaseDate:[* TO *]', 'name:["" TO *]', 'name:[* TO ""]', 'hp:["" TO 70]', 'attacks.damage:[0 TO 5]', 'attacks.damage:<1', 'hp:[* TO 30]', 'hp:{* TO 30}', 'hp:[300 TO *]', 'hp:{300 TO *}', 'hp:[ 60 TO 70 ]', 'hp:[60  TO  70]', 'hp:[60 to 70]', 'hp:[60 TO70]', 'hp:[60TO 70]', 'hp:[60TO70]', 'hp:[60 70]', 'hp:[60 x TO 70]', 'hp:[60 65 TO 70]', 'name:["a"x TO b]', 'hp:[60 TO 70', 'hp:[60 TO 70)', 'hp:[60 TO]', 'hp:[ TO 70]', 'hp:[]', 'hp:[', 'hp:60 TO 70', 'hp:["60" TO "70"]', 'hp:["60 " TO 70]', 'hp:[\\60 TO 70]', 'hp:[(60) TO 70]', 'hp:["*" TO 70]', 'hp:[*0 TO 70]', 'hp:[60 TO *0]',
  'hp:>300', 'hp:>=300', 'hp:<30', 'hp:<=30', 'hp:> 300', 'hp:>= 300', 'hp:>"300"', 'hp:>', 'hp:>=', 'hp:=300', 'hp:==300', 'hp:=>300', 'hp:>*', 'hp:>=*', 'hp:<*', 'hp:>>300', 'hp:<>300', 'hp:>300<310', '-hp:>30', 'number:[1 TO 3]', 'number:>100', 'number:[TG01 TO TG05]', 'number:[001 TO 003]', 'number:[1.0 TO 2.0]', 'set.total:[100 TO 102]', 'set.total:>300', 'attacks.damage:[10 TO 20]', 'attacks.damage:>200', 'convertedRetreatCost:[* TO 0]', 'convertedRetreatCost:<1', 'nationalPokedexNumbers:{1 TO 4}', 'nationalPokedexNumbers:[1 TO 4] -nationalPokedexNumbers:2', 'level:[1 TO 5]', 'level:[X TO *]', 'cardmarket.prices.avg1:[0 TO 0.05]', 'tcgplayer.prices.normal.low:{0.1 TO 0.25}', 'cardmarket.prices.lowPrice:>1000', 'cardmarket.prices.avg1:>1e3',
  'name:[a TO b]', 'name:[A TO B]', 'name:{abra TO alakazam}', 'name:[abra TO alakazam]', 'name:[é TO f]', 'name:["mr. a" TO "mr. z"]', 'name:[z TO *]', 'name:>z', 'name:<a', 'name:[1 TO 9]', 'name:[10 TO b]', 'rarity:[rare TO *]', 'artist:[* TO ab]', 'hp:[10 TO b]', 'hp:[a TO *]', 'id:[base1-1 TO base1-20]', 'types:[fire TO grass]',
  ...NUMBERS.flatMap((number) => [`hp:[${quoted(number)} TO *]`, `hp:[* TO ${quoted(number)}]`]), ...['0x78', '1_0', 'inf', '1e2', '+100', '-5', '.5', '5.', '0b11', 'NaN', 'Infinity'].flatMap((number) => [`hp:[${number} TO *]`, `hp:<${number}`, `nationalPokedexNumbers:>=${number}`, `hp:${number}`]),
  // Dates.
  ...['2020', '2020/02', '2020-02', '2020/02/07', '2020-02-07', '2020/02-07', '2020-02-07T00:00:00', '2020-02-07t00:00', '"2020/02/07 00:00:00"', '"2020-02-07 00:00"', '2020-02-07T00', '2020-02-07T00:00:00Z', '2020-02-07T00:00:00.000', '2020-2-7', '20200207', '2020/', '2020/13', '2020/02/31', '02/07/2020', '20', '12020', 'x', '""', '" 2020"', '*', '2020*'].flatMap((date) => [`set.releaseDate:[${date} TO *]`, `set.releaseDate:{* TO ${date}}`, `set.updatedAt:>=${date}`]),
  'set.releaseDate:[2020 TO 2020]', 'set.releaseDate:{2020 TO 2021}', 'set.releaseDate:[2020/02 TO 2020-02]', 'set.releaseDate:[2021 TO 2020]', 'set.releaseDate:2020', 'set.releaseDate:"2020/02/07"', 'set.releaseDate:2020/02/07', 'set.releaseDate:2020-02-07', '!set.releaseDate:2020', 'set.updatedAt:["2020/08/14 09:35:00" TO "2020/08/14 09:35"]', 'set.updatedAt:{"2020/08/14 09:35:00" TO *}', 'set.updatedAt:[2020-08-14T09:35:00 TO 2020-08-14T09:35:00]', 'set.updatedAt:[2020-08-14t09:35 TO 2020/08/14T09:35]', 'set.updatedAt:<=2020-08-14T09:35:00', 'tcgplayer.updatedAt:>2020', 'cardmarket.updatedAt:[2020 TO x]', 'set.RELEASEDATE:[x TO *]', 'set.ReleaseDate:>2020', 'releaseDate:[x TO *]', 'releaseDate:>2020', 'nothing.updatedAt:[x TO y]', 'xupdatedAt:[x TO y]', 'updatedAt.x:[x TO y]', 'name:zzz set.releaseDate:[x TO *]', 'set:[a TO b]', 'set:[2019 TO 2020]', 'set:[10 TO 20]', 'tcgplayer:[5 TO 10]',
]
const SORTS = ['', ',', ' , ', '-', '+', 'name', '-name', '+name', '--name', '-+name', '+-name', ' name', ' -name ', 'na-me', 'set.na+me', 'name,number', 'name, -number', '-name,name', 'name,-name', 'types,-hp,name', 'number', '-number', 'number.x', 'set.number', 'Name', 'name.', '.name', 'name.x', 'set', '-set', 'attacks', 'attacks.cost', '-attacks.damage', 'types.0', 'types.length', 'toString', '__proto__', 'constructor.name', 'nothing', '-nothing', 'nothing,name', 'hp', '-hp', 'evolvesFrom', '-evolvesFrom', '-rarity,evolvesFrom', 'nationalPokedexNumbers', 'set.releaseDate,number', '-set.updatedAt', 'legalities.standard,-set.id', '*', '"name"', 'name;hp', 'é',
  Array(10).fill('name').join(), 'hp,types,name,number,rarity,artist,set.id,level,id,supertype', Array(11).fill('name').join(), 'hp,types,name,number,rarity,artist,set.id,level,id,supertype,subtypes', `${Array(10).fill('name').join()},`]
const SELECTS = ['', ',', ' , ', 'id', 'id,name', 'id, name', ' id , name ', 'name,id', 'number,name,id', 'id,id', 'Id', '-id', '*', 'set', 'set.name', 'set,set.name', 'set.name,set', 'set.name,set.id', 'set.id,name,set.name', 'set.', '.set', 'set..name', 'set.name.x', 'set.images.logo', 'set.legalities,legalities', 'types', 'types.x', 'types.0', 'types.length', 'types.x,hp.x,name', 'attacks', 'attacks.name', 'attacks.cost', 'attacks.cost.x', 'attacks.damage,attacks.name', 'attacks.0', 'attacks.0.name', 'abilities.text', 'weaknesses.type', 'ancientTrait.name', 'tcgplayer', 'tcgplayer.prices', 'tcgplayer.prices.holofoil.market', 'tcgplayer.prices.holofoil.directLow', 'tcgplayer.prices.holofoil.directLow.x', 'cardmarket.prices.avg1,cardmarket.url', 'nationalPokedexNumbers', 'nothing', 'nothing.x', 'toString', '__proto__', '__proto__.x', 'constructor', 'constructor.name', 'hasOwnProperty,id', '0', 'id\ufeff', 'id\u0085', '\u00a0id',
  Array(1000).fill('set').join('.'), Array(1000).fill('a').join('.'), ['set', ...Array(500).fill('images')].join('.')]
/** What a program may say about the packing it understands, and about the answers it already has. */
const PACKING = ['gzip', 'GZIP', 'Gzip', 'gzip, deflate, br', 'br,gzip', 'deflate', 'br', 'identity', '*', '', ',', 'x-gzip', 'gzipx', 'gzip;q=1', 'gzip;q=0.5', 'gzip;q=0.001', 'gzip;q=0', 'gzip;q=0.0', 'gzip;q=0.000', 'gzip;q=0.', 'gzip;q=00', 'gzip;Q=0', 'gzip; q=0', 'gzip ;q=0', 'gzip;q = 0', 'gzip;a=b;q=0', 'gzip;q=0;a=b', 'gzip;q=0, gzip', 'br;q=0, gzip', '*;q=0', 'gzip;q=0, *', 'gzip;q=x', 'gzip q=0']
const KNOWN = ['{etag}', '{tag}', '*', ' * ', '{etag}, "a"', '"a", {etag}', '"a",{tag}', '"a" , {etag} ', 'w/{tag}', 'W/ {tag}', 'W/W/{tag}', '"a"', 'W/"a"', '', ',', 'x', '*, "a"', '"*"']

const OTHER_HEADERS: Record<string, string | string[]>[] = [{ 'accept-encoding': 'gzip', 'if-none-match': '{etag}' }, { 'if-none-match': '{etag}', 'cdn-loop': 'cloudflare' }, { 'cdn-loop': '' }, { 'if-none-match': ['"a"', '{etag}'] }, { 'if-match': '"a"' }, { range: 'bytes=0-10' }, { 'if-modified-since': 'Fri, 01 Jan 2100 00:00:00 GMT' }, { 'if-unmodified-since': 'Sat, 01 Jan 2000 00:00:00 GMT' }, { accept: 'text/html' }, { accept: 'application/xml;q=1, */*;q=0' }, { 'x-api-key': 'x' }, { authorization: 'Bearer x' }, { 'x-skip-limit-key': 'x' }, { 'x-http-method-override': 'DELETE' }, { 'x-forwarded-for': ['203.0.113.1', '203.0.113.2'] }, { 'x-forwarded-proto': 'https', 'x-forwarded-host': 'a.example' }, { origin: 'https://app.example' }, { origin: 'null' }, { cookie: 'a=b' }, { 'cache-control': 'no-cache', pragma: 'no-cache' }, { te: 'trailers' }, { 'accept-encoding': ['br', 'gzip'] }, { 'accept-encoding': ['gzip', 'br'] }, { 'accept-encoding': ['gzip;q=0', 'br'] }]

/** The same each time, whatever cards there are. Each is there for a branch in src/ or a row in docs/go/migration.md. */
export function fixedQuestions(): Question[] {
  const asked: Question[] = [], add = (...addresses: string[]) => { for (const address of addresses) asked.push(usual(address)) }
  const withEach = (path: string, name: string, values: readonly string[]) => add(...values.map((value) => `${path}${path.includes('?') ? '&' : '?'}${name}=${encodeURIComponent(value)}`))
  const ids = '&select=id&pageSize=250', card = '/v2/cards/base1-4'

  add(...SEARCHES.map((search) => `/v2/cards?q=${encodeURIComponent(search)}${ids}`))
  // Sets and Japanese cards have other fields and letters.
  add(...['name:ハ*', 'name:バ*', 'name:パ*', 'name:ﾊ*', 'name:ロケット団', 'name:ロケット団のミュウツーex', 'name:ミュウツー', 'name:ロケット 団', 'name:"団のミュウツー"', 'name:ミュウツーEX', 'name:ー', 'name:ピカチュウ OR name:リザードン', 'name:リザ?ドン', 'name:か\u3099*', 'name:が*', 'name:[ア TO イ]', 'types:fire', 'set.name:クレイバースト', 'hp:>300', 'number:001', 'id:SV3_ja-66', 'legalities.standard:legal', '*'].map((search) => `/ja/v2/cards?q=${encodeURIComponent(search)}${ids}`))
  for (const version of ['/v2', '/ja/v2']) add(...['*', 'name:base', 'series:sword', 'releaseDate:[2020-01-01 TO 2021]', 'releaseDate:>=2020/02/07', 'updatedAt:>x', 'total:>200', 'total:[* TO 20]', 'legalities.standard:legal', 'legalities:legal -series:sword', 'ptcgoCode:*', 'images.logo:*logo*', 'id:sv*', 'number:1', '('].map((search) => `${version}/sets?q=${encodeURIComponent(search)}`))
  for (const list of ['/v2/cards?pageSize=40&select=id&q=set.id%3Abase1', '/v2/cards?pageSize=60&select=id&q=set.id%3A(swsh12tg%20OR%20ecard2)', '/v2/sets?pageSize=40&select=id', '/ja/v2/cards?pageSize=40&select=id&q=types%3Afire']) withEach(list, 'orderBy', SORTS)
  for (const path of [card, '/v2/cards/xy7-54', '/v2/cards/sv3-125', '/v2/cards?pageSize=3', '/v2/sets/base1', '/v2/sets?pageSize=2', '/ja/v2/cards/SV3_ja-66']) withEach(path, 'select', SELECTS)
  for (const name of ['page', 'pageSize']) for (const path of ['/v2/cards?select=id', '/v2/sets?select=id', '/v1/cards?name=mew', '/v1/sets']) withEach(path, name, NUMBERS)
  withEach('/v2/cards/sv3-125/prices', 'days', [...NUMBERS, '30', '90', '3659', '3660', '3661', '9999'])
  // Cards that only one of the shops has, and with and without a reverse holo.
  for (const id of ['base1-4', 'base1-8', 'base1-73', 'base2-45', 'ex1-94', 'np-8', 'tkxyw-30', 'xy7-54', 'sv3-125', 'swsh45sv-SV005', 'si1-1']) add(`/v2/cards/${id}/prices`, `/v2/cards/${id}/prices?days=1`, `/v2/cards/${id}/prices?days=2`, `/v2/cards/${id}/prices?days=3660`, `/prices/tcgplayer/${id}`, `/prices/cardmarket/${id}`, `/v2/cards/${id}`)
  // Some of these prices are null.
  add('/v2/cards?orderBy=tcgplayer.prices.holofoil.directLow&select=id', '/v2/cards?orderBy=-tcgplayer.prices.holofoil.directLow&select=id')
  add('/v2/sets/base1-4/prices', '/v2/types/base1-4/prices', '/v2/sets/base1/prices', '/v2/cards/base1/prices', '/v2/prices/base1-4/prices')
  add('/v2/cards?page=87&pageSize=250&select=id', '/v2/cards?page=88&select=id', '/v2/cards?page=3&pageSize=7&q=name%3Amew&orderBy=-hp')

  // A parameter twice, written in other ways, or not meant for this address.
  for (const [name, one, other] of [['q', 'name:mew', 'name:abra'], ['orderBy', 'name', '-name'], ['select', 'id', 'name'], ['page', '2', '3'], ['pageSize', '2', '3']] as const) {
    const path = '/v2/cards?' + Object.entries({ q: 'types:fire', pageSize: '5' }).filter(([usually]) => usually !== name).map((pair) => pair.join('=')).join('&')
    add(`${path}&${name}=${one}&${name}=${other}`, `${path}&${name}=&${name}=${other}`, `${path}&${name}=${one}&${name}=`, `${path}&${name.toUpperCase()}=${one}`, `${path}&${name}[]=${one}`, `${path}&%${name.charCodeAt(0).toString(16)}${name.slice(1)}=${one}`, `${path}&${name}`, `${path}&${name}==${one}`, `${path};${name}=${one}`, `${path}&&${name}=${one}&`, `${path}&+${name}=${one}`)
  }
  add(`${card}?q=name:abra&orderBy=name&page=9&pageSize=x`, '/v2/types?q=(&page=0', '/v2/types?select=x', '/health?select=ok', '/v2/cards?nothing=1&pageSize=1', '/v2/cards?', '/v2/cards?&', '/v2/cards??pageSize=1', '/v2/cards?pageSize=1?', '/v2/cards?pageSize=1#&page=2', '/v2/cards?pageSize=1&q=name:%', '/v2/cards?pageSize=1&q=name:%zz', '/v2/cards?pageSize=1&q=name:%FF', '/v2/cards?pageSize=1&q=name:%C3', '/v2/cards?pageSize=1&q=name:mew+types:psychic', '/v2/cards?pageSize=1&q=name:mew%2Btypes:psychic', '/v2/cards?pageSize=1&q=name:%ED%A0%80', '/v2/cards?pageSize=1&q=name:\\mew', `/v2/cards?pageSize=1&q=name:mew${'&a=b'.repeat(1500)}`)

  // Addresses.
  const below = ['', '/', '//', '/x', '/x/y', '/x/y/z', '/.', '/..', '/./x', '/../sets', '/%2e%2e/sets', '/%2F', '/%', '/%zz', '/%FF', '/%00', '/%20', '/+', '/;', '/a;b', '/\\x', '/%5Cx', '/prices', '/prices/', '/Prices', '/%70rices', '/prices/x', '/prices?days=5', '/prices?days=x', '/é', '/%C3%A9', '/~', '/a:b', '/a|b', '/"', '/{x}', '/?x', '/#x']
  for (const path of ['', '/v2', '/v2/cards', card, '/v2/cards/none', '/v2/sets', '/v2/sets/base1', '/v2/types', '/v2/subtypes', '/v2/supertypes', '/v2/rarities', '/v1', '/v1/cards', '/v1/cards/base1-4', '/v1/sets', '/v1/sets/base1', '/v1/types', '/v1/subtypes', '/v1/supertypes', '/v1/rarities', '/ja', '/ja/v2', '/ja/v2/cards', '/ja/v2/cards/SV3_ja-66', '/ja/v2/sets', '/ja/v2/sets/SV3_ja', '/ja/v2/types', '/ja/v2/rarities', '/ja/v1', '/ja/v1/cards', '/health', '/prices', '/prices/tcgplayer', '/prices/tcgplayer/base1-4', '/prices/cardmarket/base1-4', '/prices/cardmarket/none', '/prices/ebay/base1-4', '/metrics', '/usage', '/favicon.ico', '/v3', '/V2/cards', '/v2/Cards', '/en/v2/cards']) for (const more of below) if (path || more) add(`${path}${more}${/^\/(v[12]|ja\/v2)\/(cards|sets)$/.test(path) && !more.includes('?') && !more.includes('#') ? '?pageSize=2' : ''}`)
  add('/v2/cards/BASE1-4', '/v2/cards/base1%2D4', '/v2/cards/base1-4%20', '/v2/cards/%20base1-4', '/v2/cards/base1-04', '/v2/cards/toString', '/v2/cards/__proto__', '/v2/sets/constructor', '/v2/constructor', '/v1/cards/__proto__', '/v2/cards/SV3_ja-66', '/ja/v2/cards/base1-4', '/v2/cards/ecard2-H1', '/v2/cards/swsh45sv-SV005', '/prices/toString/base1-4', '/x/../v2/types', '/%76%32/types', '//v2//types//', '/v2/cards/si1-1/prices', '/v2/cards/sv3-125/prices?days=5&days=x', '/v2/cards/sv3-125/prices/?days=9999', '/v2/cards/sv3-125/%70rices?days=9999')

  // Headers and methods, for each kind of answer.
  const kinds = [card, '/v2/sets', '/v2/cards?pageSize=5&q=name:mew', '/v2/types', '/v2/cards?pageSize=1&q=name:zzz', '/v2/cards/none', '/v2/cards?q=(', '/v1/cards?pageSize=3', '/v1/cards/none', '/ja/v2/cards/SV3_ja-66', '/prices/tcgplayer/sv3-125', '/v2/cards/sv3-125/prices', '/health', '/v2/%']
  for (const path of kinds) {
    const ask = (headers: Record<string, string | string[]>, method = 'GET') => asked.push(usual(path, method, headers))
    for (const packing of PACKING) ask({ 'accept-encoding': packing })
    for (const known of KNOWN) ask({ 'if-none-match': known })
    for (const headers of OTHER_HEADERS) ask(headers)
    ask({ 'if-none-match': '{etag}' }, 'HEAD'); ask({ 'accept-encoding': 'gzip' }, 'HEAD')
    for (const method of [...METHODS.filter((method) => method !== 'CONNECT'), 'FOO']) ask({}, method)
    for (const wanted of ['x-api-key', 'X-API-Key, Content-Type', '', 'é', '*']) ask({ origin: 'https://app.example', 'access-control-request-headers': Buffer.from(wanted).toString('latin1') }, 'OPTIONS')
    ask({ 'access-control-request-method': 'DELETE' }, 'OPTIONS'); ask({ 'access-control-request-private-network': 'true' }, 'OPTIONS'); ask({ 'access-control-request-headers': 'x-api-key' })
  }

  // Only answers of more than 1024 bytes are packed. These have exactly 1024 and 1025 as long as nobody corrects a name or HP in these old sets.
  for (const list of ['ecard1&select=name&pageSize=49', 'base1&select=id&pageSize=54', 'base1&select=name&pageSize=49', 'gym1&select=hp&pageSize=84']) asked.push(usual(`/v2/cards?q=set.id:${list}`, 'GET', { 'accept-encoding': 'gzip' }))

  // Version 1 has a parameter for each field.
  const older: [name: string, values: string[]][] = [
    ['name', ['mew', 'MEW', 'é', 'pokedex', 'farfetch‘d', 'mew|abra', 'dark,char', 'dark,char|mew', ',', '|', '||', 'mew|', '|mew', ',mew', ' mew', '', ' ', '*', 'me?', 'mew ex', 'zzz', 'ｍｅｗ', 'gte5', '\u0085', '😀']],
    ['hp', ['120', '0120', '120|130', '120,130', 'gte300', 'gt300', 'lte30', 'lt30', 'gte300|lt30', 'gt100,lt120', 'GTE300', 'gte', 'gte 300', 'gte30.5', 'gte-5', 'gte0x10', 'xgte100', 'gte100x', '120|', 'undefined', '12', '120.0', 'none', ' 120', `gte${'9'.repeat(30)}`, 'lte0']],
    ['attackDamage', ['30', '30+', 'xgte100', 'gte100x', 'gte200', 'gt200', 'lte10', 'lt10', '×']], ['attackCost', ['fire', 'colorless', 'Free', 'fire,fire|x', 'undefined']], ['attackName', ['slash', 'fire,spin']], ['attackText', ['flip a coin', 'heads,tails']], ['abilityName', ['energy burn', 'undefined']], ['abilityText', ['once']], ['abilityType', ['ability', 'pokémon power', 'poke-body']],
    ['contains', ['ability', 'attacks', 'text', 'ancientTrait', 'weaknesses', 'resistances', 'ability,attacks', 'ability|text', 'x', 'name', 'ATT']], ['weaknesses', ['fire', 'fire|water', '×2']], ['resistances', ['fighting']], ['ability', ['energy']], ['ancientTrait', ['x']], ['attacks', ['slash', 'object']], ['text', ['prize']], ['types', ['fire', 'fire,water', 'fire|water', 'Fir']],
    ['id', ['base1-4', 'BASE1-4', 'base1', 'base1-4|base1-5']], ['setCode', ['base1', 'base', 'base1|base2']], ['set', ['base', 'Base']], ['series', ['base', 'sword']], ['number', ['4', '04', 'TG01', 'gte200']], ['supertype', ['pokemon', 'Pokémon', 'poke', 'trainer']], ['subtype', ['mega', 'basic', 'stage 1', 'stage', 'gx', 'item']], ['rarity', ['rare', 'common', 'rare holo']], ['nationalPokedexNumber', ['6', '06', 'gte1000', 'lt2']],
    ['retreatCost', ['colorless', 'color', 'colorless,x', '']], ['convertedRetreatCost', ['0', '4', 'gte4', 'lt1', '00', 'x', '0|']], ['level', ['76', 'x']], ['evolvesFrom', ['charmeleon', 'char', 'undefined']], ['artist', ['arita', 'mitsuhiro arita']], ['imageUrl', ['https']], ['Name', ['mew']], ['nothing', ['x', '']], ['constructor', ['x']], ['toString', ['x', 'function']], ['__proto__', ['x', 'object']], ['hasOwnProperty', ['x']], ['q', ['name:mew']], ['orderBy', ['name']], ['select', ['id']],
  ]
  for (const [name, values] of older) withEach('/v1/cards?pageSize=20', name, values)
  for (const [name, values] of [['name', ['base', 'BASE', 'base|jungle', 'base,2', 'zzz']], ['code', ['base1', 'BASE1', 'base', 'base1|base2']], ['ptcgoCode', ['bs', 'PR']], ['series', ['sword']], ['totalCards', ['102', 'gte300', 'lt20', '10']], ['standardLegal', ['true', 'false', 'TRUE', 'tru', '1']], ['expandedLegal', ['true', 'false', 'tru', 'gte1']], ['releaseDate', ['2020', '02/07/2020', '02/07']], ['updatedAt', ['2020']], ['contains', ['ability']], ['attackDamage', ['30']], ['constructor', ['x']], ['toString', ['x']]] as const) withEach('/v1/sets', name, values)
  add('/v1/cards?name=mew&name=ex&pageSize=5', '/v1/cards?name=&name=mew&pageSize=5', '/v1/cards?hp=gte100&hp=lt120&types=fire&pageSize=5', '/v1/cards?pageSize=2&pageSize=3', '/v1/cards?page=2&page=3&pageSize=2', '/v1/cards?pageSize=&pageSize=3', '/v1/cards?page=0x2&pageSize=1e1', '/v1/cards?name=%FF', '/v1/cards?name=%', '/v1/cards?page=22&pageSize=1000', '/v1/cards?page=23&pageSize=1000', '/v1/cards?name=mew;hp=60')
  return [...asked, ...rawQuestions()]
}

/** Numbers are sorted the same in every language, so a few stand for all. */
const SOME_NUMBERS = ['nationalPokedexNumbers', 'convertedRetreatCost', 'cardmarket.prices.trendPrice']

/** Everything that is asked. `read` gets the JSON of an address from the first server. */
export async function allQuestions(read: (path: string) => Promise<any>): Promise<Question[]> {
  const luck = dice(7), asked: Question[] = []
  const add = (...addresses: string[]) => { for (const address of addresses) asked.push(usual(address)) }
  /** All items of a list. Its pages are questions too, and so is the one after the last. */
  const everything = async (path: string, key: string, size: number) => {
    const items: Item[] = []
    for (let page = 1, got = size; got === size; page++) {
      const address = `${path}?page=${page}&pageSize=${size}`, found = (await read(address))[key] as Item[]
      add(address); items.push(...found); got = found.length
      if (got < size) add(`${path}?page=${page + 1}&pageSize=${size}`)
    }
    return items
  }
  const japanese = (await read('/health')).japanese !== null, versions = japanese ? ['/v2', '/ja/v2'] : ['/v2']
  const lists = await Promise.all([
    ...versions.flatMap((version) => ['cards', 'sets'].map((name) => ({ path: `${version}/${name}`, key: 'data', id: 'id', size: 250 }))),
    ...['cards', 'sets'].map((name) => ({ path: `/v1/${name}`, key: name, id: name === 'sets' ? 'code' : 'id', size: 1000 })),
  ].map(async (list) => { const items = await everything(list.path, list.key, list.size), { fields, texts, counts } = fieldsOf(items); return { ...list, items, fields, texts, counts, names: [...fields.keys()] } }))

  for (const { path, items, id, names, texts, counts } of lists) {
    add(path, ...items.map((item) => `${path}/${encodeURIComponent(String(item[id]))}`))
    if (path.startsWith('/v1')) continue
    const last = Math.ceil(items.length / PAGE)
    for (const field of names) {
      const sorted = (direction: string, pages: readonly number[]) => add(...[...new Set(pages)].map((page) => `${path}?orderBy=${direction}${field}&select=id&pageSize=${PAGE}&page=${page}`))
      const some = [1, 1 + luck.below(last)]
      // Two neighbours that changed places can stand anywhere in the list, and text is what two languages sort differently. So every place where one text follows another is asked for.
      // What cards say about their set is the same few texts that the list of sets sorts, and there every one of them has its neighbours on the first page.
      const whole = (texts.has(field) || SOME_NUMBERS.includes(field)) && !field.startsWith('set.') && counts.get(field)!.size > 1
      // The number of a card is sorted by the first digits in it, so its places are others.
      sorted('', !whole ? some : field === 'number' ? Array.from({ length: last }, (_, i) => i + 1) : [...some, ...pagesWithOrder(counts.get(field)!, items.length)])
      sorted('-', [1, 1 + luck.below(last)])
    }
  }
  for (const name of ['types', 'subtypes', 'supertypes', 'rarities']) add(...[...versions, '/v1'].map((version) => `${version}/${name}`))

  const examples = new Set(paths.flatMap((path) => {
    const { parameters = [], responses } = api.paths[path]!.get, whole = exampleOf(path)
    return [whole, ...parameters.map((parameter) => resolved(parameter)).filter((parameter) => parameter.in === 'query').map(({ name, example }) => `${whole}?${name}=${encodeURIComponent(example ?? '')}`),
      ...Object.values(responses).flatMap((response) => Object.values(resolved(response).content?.['application/json'].examples ?? {})).map(({ summary }) => encodeURI(summary.slice('GET '.length)))]
  }))
  add(...examples)
  // The same questions in other ways: packed, without the content, by somebody who already has the answer, from a web page, through a network that keeps copies, or to change something.
  const ways: [method: string, headers: Record<string, string>][] = [
    ['GET', { 'accept-encoding': 'gzip' }], ['HEAD', {}], ['GET', { 'if-none-match': '*' }], ['HEAD', { 'accept-encoding': 'gzip' }], ['GET', { 'accept-encoding': 'br, gzip;q=0' }], ['GET', { 'if-none-match': 'W/"old", "older"' }], ['GET', { 'cdn-loop': 'cloudflare' }],
    ['OPTIONS', {}], ['OPTIONS', { origin: 'https://app.example', 'access-control-request-method': 'GET', 'access-control-request-headers': 'x-api-key' }], ['POST', {}], ['PUT', {}], ['DELETE', {}], ['PATCH', {}], ['TRACE', {}],
  ]
  for (const address of examples) for (const [method, headers] of ways) asked.push(usual(address, method, headers))

  const cards = lists[0]!.items.map((item) => encodeURIComponent(String(item.id)))
  cards.forEach((id, i) => {
    const [method, headers] = ways[i % 3]!
    asked.push(usual(`/v2/cards/${id}`, method, headers))
    if (i % 4 === 0) add(`/v2/cards/${id}/prices${luck.pick(['', '?days=7', '?days=3660', '?days=0'])}`, `/prices/${luck.pick(['tcgplayer', 'cardmarket'])}/${id}`)
  })

  // The older card search reads every card each time, so it gets fewer of them.
  const slow = lists.find(({ path }) => path === '/v1/cards')!, others = lists.filter((list) => list !== slow)
  for (let i = 0; i < 20_000; i++) {
    const list = luck.chance(6) ? slow : luck.pick(others)
    add(list.path.startsWith('/v1') ? madeUpV1(list.key, list.fields, luck) : madeUp(list.path, list.fields, list.names, luck))
  }
  for (let i = 0; i < 3_000; i++) add(oddAddress(luck))
  return [...asked, ...fixedQuestions()]
}
