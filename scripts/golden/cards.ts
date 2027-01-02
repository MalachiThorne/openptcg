/**
 * Writes every set, card and shop link as today's code puts them together, in the usual order of a search, for internal/cards to compare with.
 * Usage: node scripts/golden/cards.ts          prints one line for each. Not kept in git: the texts belong to others, and change with every new card
 *        node scripts/golden/cards.ts speed    how long Node needs to load both languages
 * To compare both versions: npm run compare -- cards
 */
import { loadJapanese, loadStore } from '../../src/load.ts'
import type { Store } from '../../src/store.ts'

function* lines(name: string, { sets, cardsByNumber, links }: Store): Iterable<string> {
  yield `catalog ${name}`
  // Issue #101 brings the Standard marks to the Go version. Until then they are left out.
  for (const { legalities } of [...sets, ...cardsByNumber]) delete legalities!.standard
  for (const set of sets) yield `set ${JSON.stringify(set)}`
  for (const card of cardsByNumber) yield `card ${JSON.stringify(card)}`
  for (const id of Object.keys(links).sort()) yield `link ${id} ${links[id]!.tp ?? 0} ${links[id]!.cm ?? 0} ${links[id]!.reverse === 1}`
}

if (process.argv[2] === 'speed') {
  const started = performance.now()
  const kept = [await loadStore('original'), await loadJapanese()]
  console.log(`${Math.round(performance.now() - started)} ms for ${kept.reduce((sum, { cards }) => sum + cards.length, 0)} cards`)
} else {
  for (const [name, store] of [['English original', await loadStore('original')], ['English tcgdex', await loadStore('tcgdex')], ['Japanese original', await loadJapanese()]] as const) {
    process.stdout.write(`${[...lines(name, store)].join('\n')}\n`)
  }
}
