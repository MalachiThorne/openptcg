/**
 * Writes what today's server reads in an address, for internal/api to compare with. The Go tests run it by themselves, and nothing of it is kept in git: it is always the same.
 * Usage: node scripts/golden/address.ts          prints 300,000 odd addresses after one slash and 40,000 that name a computer, each as [address, [path, parameters]], or as [address, null] when it is refused
 *        node scripts/golden/address.ts speed    how long Node needs for an ordinary one, to compare with: go test -run xxx -bench ReadTarget ./internal/api
 *
 * Not among them, because Go reads them in another way on purpose (docs/go/migration.md): computers with a number that is no IP address, with letters beyond ASCII, or with "xn--" in front, and programs other than http and https.
 */

/** The same numbers each time, so that a difference can be looked at again. */
let seed = 7
const below = (end: number) => (seed = (seed * 48271) % 2147483647) % end
const pick = (list: readonly string[]) => list[below(list.length)]!

// From docs/go/experiments/address/js.mjs.
const PIECES = ['/', '/', '//', '.', '..', '%2e', '%2E', '%2f', '%5C', '\\', '?', '&', '&', '=', '=', '+', ';', '#', '%', '%zz', '%4', 'a', 'v2', 'cards', 'q', 'é', 'Ã', '%C3%A9', '%C3', '%E3%81', '%E3%81%82', '%F0%9F%98%80', '%ED%A0%80', '%C0%AF', '%EF%BB%BF', '%00', '%0A', '%20', ':', '*', '"', "'", '<', '{', '|', '^', '`', '[', '~', '%25', '%2B', '%26', '%3D', '-', '1']
const pieces = (most: number) => Array.from({ length: 1 + below(most) }, () => pick(PIECES)).join('')
/** What may stand in front of a computer's name. With "http://" in front, Node allows fewer signs in the name than a browser does. */
const STARTS = ['//', '//', '/\\', '///', '/\\/', 'http://', 'http://', 'https://', 'HTTP://', 'http:///']
const USERS = ['', '', '', '', '', '', '@', ':@', 'a@', 'a:b@', ':b@', 'a@b@', '%40@']
const HOSTS = ['x', 'x', 'v2', 'localhost', 'cards.example', 'cards.example.', 'a-b', 'a_b', 'a%62c', '%61', '127.0.0.1', '[::1]', '[::ffff:1.2.3.4]', '', '', 'a b', 'a<b', 'a>b', 'a^b', 'a|b', 'a%b', 'a%20b', 'a%2Fb', 'a%3Ab', 'a%40b', 'a%00b', 'a%7Fb', 'a%', '[', '[]', '[::1', '::1]', '[x]', '[::1]x', '[1.2.3.4]', '[fe80::1%25a]', 'a[b', "a'b", 'a"b', 'a{b', 'a*b', 'a~b', 'a;b', 'a=b&c']
const PORTS = ['', '', '', '', ':', ':80', ':443', ':3000', ':0080', ':65535', ':65536', ':99999999999999999999', ':x', ':8x', ':-1', ':+1', ':80:80', ':%38']

function read(address: string): [string[], [string, string][]] | null {
  // Node refuses these before today's code sees the request.
  if (/[^!-~]/.test(address) || (!/^(?:\/|\*)/.test(address) && !/^https?:\/\/[^/?#\\"`{}]*(?:[/?]|$)/i.test(address))) return null
  try {
    const url = new URL(address, 'http://localhost')
    // With a name or a password in the address no Request can be made from it.
    if (url.username || url.password) return null
    return [url.pathname.split('/').filter(Boolean).map(decodeURIComponent), [...url.searchParams]]
  } catch { return null }
}

if (process.argv[2] === 'speed') {
  const ordinary = '/v2/cards?q=set.name%3A%22Base%20Set%22%20supertype%3Apok%C3%A9mon&orderBy=-set.releaseDate,number&page=2&pageSize=50&select=id,name'
  for (let round = 0; round < 6; round++) {
    const started = performance.now()
    for (let i = 0; i < 200_000; i++) read(ordinary)
    console.log(`${((performance.now() - started) / 200).toFixed(2)} µs`)
  }
} else {
  const lines: string[] = []
  const add = (address: string) => { lines.push(JSON.stringify([address, read(address)])) }
  for (let i = 0; i < 300_000; i++) add(`/${pick(['v2', 'x', 'cards', '.'])}${pieces(9)}`)
  for (let i = 0; i < 40_000; i++) add(`${pick(STARTS)}${pick(USERS)}${pick(HOSTS)}${pick(PORTS)}${pick(['', '/', '/v2/cards', '/v2', '?q=1', '?', '#x', '\\v2'])}${below(2) ? pieces(3) : ''}`)
  process.stdout.write(`${lines.join('\n')}\n`)
}
