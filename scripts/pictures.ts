/**
 * Checks that cards have a picture, and finds another one for those that don't: first at TCGdex, then at Scrydex,
 * which hosts the pictures of the newest sets in the source data, then at TCGplayer, whose older ones are small. Only links are stored, never the pictures.
 * Usage: node scripts/pictures.ts          the cards from imported/, about 1,000 small requests
 *        node scripts/pictures.ts me5 svp  only these sets
 *        node scripts/pictures.ts --all    every card, about 42,000 requests: a few minutes, so not more often than needed
 * Writes mapping/pictures.json and lists the cards that have no picture anywhere, and the sets that lack a symbol or logo.
 */
import { readFile, writeFile } from 'node:fs/promises'
import { loadCards, loadCorrections } from '../src/load.ts'
import type { Corrections } from '../src/store.ts'
import type { CardSet, RawCard } from '../src/types.ts'
import { scrydexSet } from './sets.ts'
import { productPicture } from './tcgplayer.ts'

type Images = RawCard['images']
const AT_ONCE = 12
const file = new URL('../mapping/pictures.json', import.meta.url)

async function head(url: string): Promise<Response> {
  for (let attempt = 1; ; attempt++) {
    try {
      const response = await fetch(url, { method: 'HEAD', headers: { 'User-Agent': 'openptcg/0.1' }, signal: AbortSignal.timeout(20_000) })
      if (response.status < 500 && response.status !== 429) return response
      throw new Error(`${response.status} from ${url}`)
    } catch (error) {
      if (attempt === 7) throw error
      await new Promise((resolve) => setTimeout(resolve, attempt * 2000))
    }
  }
}

const scrydex = (id: string): Images => ({ small: `https://images.scrydex.com/pokemon/${id}/small`, large: `https://images.scrydex.com/pokemon/${id}/large` })
const tcgdex = (path: string): Images => ({ small: `https://assets.tcgdex.net/en/${path}/low.png`, large: `https://assets.tcgdex.net/en/${path}/high.png` })

/** Scrydex answers 200 with a "no picture" card or logo for anything it lacks. Asking for one that cannot exist shows what that looks like. */
const placeholders = new Set(await Promise.all([...Object.values(scrydex('none-0')), scrydexSet('none').logo].map(async (url) => (await head(url)).headers.get('etag'))))
if (placeholders.has(null)) throw new Error('Scrydex no longer tags its pictures, so its placeholder cannot be recognised')

const exists = async (url: string | undefined) => {
  if (!url) return false
  const response = await head(url)
  return response.ok && !(url.includes('images.scrydex.com') && placeholders.has(response.headers.get('etag')))
}
const complete = async (images: Images) => (await exists(images.small)) && (await exists(images.large))

const wanted = process.argv.slice(2)
const { datasets, links } = await loadCards()
/** The pictures that corrections/ chose. The first two files are written by scripts, one of them by this one. */
const corrected = Object.assign({}, ...(await loadCorrections()).slice(2)) as Corrections
const imported = new Set((await loadCards(['imported/'])).datasets.slice(1).flatMap((data) => Object.values(data.cards).flat()).map((card) => card.id))
const cards = new Map(datasets.flatMap((data) => Object.entries(data.cards).flatMap(([setId, list]) => list.map((card) => [card.id, { setId, card }] as const))))
const queue = [...cards.values()].filter(({ setId, card }) => (wanted.includes('--all') ? true : wanted.length ? wanted.includes(setId) : imported.has(card.id)))
const total = queue.length

const found = JSON.parse(await readFile(file, 'utf8').catch(() => '{}')) as Record<string, { images: Images }>
const none = new Map<string, string[]>()
await Promise.all(Array.from({ length: AT_ONCE }, async () => {
  for (let next = queue.pop(); next; next = queue.pop()) {
    const { setId, card } = next, { img: image, tp: product } = links[card.id] ?? {}
    delete found[card.id]
    if (await complete(corrected[card.id]?.images ?? card.images)) continue
    const other = [...(image ? [tcgdex(image)] : []), scrydex(card.id), ...(product ? [productPicture(product)] : [])]
    let picture: Images | undefined
    for (const images of other) if (images.small !== card.images.small && (await complete(images))) { picture = images; break }
    if (picture) found[card.id] = { images: picture }
    else none.set(setId, [...(none.get(setId) ?? []), card.number])
  }
}))

const order = [...cards.keys()]
const lines = order.filter((id) => found[id]).map((id) => `${JSON.stringify(id)}:${JSON.stringify(found[id])}`)
await writeFile(file, `{\n${lines.join(',\n')}\n}\n`)
const missing = [...none.values()].flat().length
console.log(`Checked ${total} cards. ${lines.length} use a picture from another host. ${missing} have no picture anywhere:\n`)
for (const [setId, numbers] of [...none].sort()) console.log(`- \`${setId}\`: ${numbers.sort((a, b) => a.localeCompare(b, 'en', { numeric: true })).join(', ')}`)

const ours = new Map(datasets.flatMap((data, i) => data.sets.map((set): [string, { set: CardSet; added: boolean }] => [set.id, { set, added: i > 0 }])))
const sets = [...ours.values()].filter(({ set, added }) => (wanted.includes('--all') ? true : wanted.length ? wanted.includes(set.id) : added)).map(({ set }) => set)
const lacking: string[] = []
for (const { id, images } of sets) {
  const kinds: string[] = []
  for (const kind of ['symbol', 'logo'] as const) if (!(await exists(images[kind]))) kinds.push(kind)
  if (kinds.length) lacking.push(`- \`${id}\`: ${kinds.join(', ')}`)
}
console.log(`\n${lacking.length} of ${sets.length} sets lack a symbol or logo:\n\n${lacking.join('\n')}`)
