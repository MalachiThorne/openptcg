/**
 * Lists what TCGplayer sells that we have no card for. TCGplayer is independent of our card sources, so it shows what they all miss.
 * Usage: node scripts/coverage.ts [folder with the shops' lists]
 */
import { fileURLToPath } from 'node:url'
import { loadStore } from '../src/load.ts'
import { SKIP_TCGPLAYER } from './sets.ts'
import { nameKey, numberKey, tcgplayerProducts } from './shops.ts'

const cache = process.argv[2] ?? fileURLToPath(new URL('../data/shops', import.meta.url))
const { products, groups, released } = await tcgplayerProducts(cache)
const store = await loadStore('original')
const linked = new Set(Object.values(store.links).map((link) => link.tp))
const known = new Set(store.cards.map((card) => `${numberKey(card.number)} ${nameKey(card.name)}`))
const today = new Date().toISOString().slice(0, 10)

console.log(`We have ${store.cards.length} cards in ${store.sets.length} sets.\n\nTCGplayer groups with none of our cards:\n`)
for (const [id, name] of groups) {
  if (SKIP_TCGPLAYER.test(name)) continue
  const own = products.filter((product) => product.group === id)
  if (!own.length || own.some((product) => linked.has(product.id))) continue
  const missing = new Set(own.map((product) => `${product.number} ${product.name}`).filter((key) => !known.has(key)))
  if (missing.size) console.log(`- **${name}**: ${missing.size} cards${released.get(id)! > today ? `, out on ${released.get(id)}` : ''}`)
}
