/**
 * Writes JSON as JavaScript does, one piece on each line, for internal/jsonvalue to compare with. The Go tests run it by themselves.
 * Nothing of it is kept in git: the cards alone are 40 MB, and belong to others.
 * Usage: node scripts/golden/json.ts cards|characters|numbers|odd
 */
import { loadJapanese, loadStore } from '../../src/load.ts'

/** Numbers as the 64 bits they are stored in, and how they are written. */
function* numbers(): Iterable<string> {
  const view = new DataView(new ArrayBuffer(8))
  const line = (value: number) => { view.setFloat64(0, value); return `${view.getBigUint64(0)} ${JSON.stringify(value)}` }
  for (const value of [0, -0, 1, 1234.5, 1e20, 1e21, 1.5e21, 1e-6, 1e-7, 123456789012345680000, 0.1 + 0.2, 5e-324, 1.7976931348623157e308, 9007199254740992]) yield line(value)
  // Made up, but the same ones every time.
  let seed = 1n
  for (let i = 0; i < 200_000; i++) {
    seed = (seed * 6364136223846793005n + 1442695040888963407n) & 0xffffffffffffffffn
    view.setBigUint64(0, seed)
    const value = view.getFloat64(0)
    if (Number.isFinite(value)) yield line(value)
  }
  // Every price below 1000.
  for (let i = 0; i < 100_000; i++) yield line(i / 100)
}

function* characters(): Iterable<string> {
  // Without the halves of emojis, which are no characters. Go puts U+FFFD in their place.
  for (let i = 0; i < 0x10000; i++) if (i < 0xd800 || i > 0xdfff) yield JSON.stringify(String.fromCharCode(i))
}

/** What JavaScript reads, and what it makes of it. */
const ODD = [
  '399.90', '1.0', '-0', '-0.0', '[-0,0]', '1e21', '1E+2', '1e400', '-1e400', '1e-400', '12345678901234567890', '0.1e1',
  ' [ 1 , 2 ] ', '{}', '[]', '[[],{}]', 'null', 'true', 'false', '""', '{"a":null,"b":[],"c":{},"d":""}',
  '{"a":1,"b":2,"a":3}', '{"b":1,"10":2,"9":3,"a":4,"0":5}', '{"01":1,"1":2,"-1":3,"1.5":4,"4294967294":5,"4294967295":6,"4294967296":7}', '{"2":1,"x":0,"1":2,"2":3}',
  '{"__proto__":1,"constructor":2}', '{"":1}', '{"Pok\\u00e9mon":"Pok\\u00e9mon \\u0026 <b>\\/"}', '"\\ud83d\\ude00"', '"\\u0000\\u001f\\u007f\\u2028\\b\\f\\n\\r\\t\\"\\\\"',
]

const WHAT: Record<string, () => Iterable<string> | Promise<Iterable<string>>> = {
  cards: async () => [...(await loadStore('original')).cardsByNumber, ...(await loadJapanese()).cardsByNumber].map((card) => JSON.stringify(card)),
  characters, numbers,
  odd: () => ODD.flatMap((text) => [text, JSON.stringify(JSON.parse(text))]),
}
const write = WHAT[process.argv[2] ?? '']
if (!write) throw new Error(`Say what to write: ${Object.keys(WHAT).join(', ')}`)
process.stdout.write([...await write()].join('\n') + '\n')
