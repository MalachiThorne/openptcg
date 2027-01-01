/** What the visitors ask for. k6 uses it in rush.js, and scripts/load.ts works out with it what a network that keeps copies would still ask the server. */

/** A few things are asked for very often and most things rarely, as with every popular site (Zipf). */
const popular = (list) => list[Math.min(list.length, Math.floor(Math.pow(list.length + 1, Math.random()))) - 1]
const any = (list) => list[Math.floor(Math.random() * list.length)]
const exact = (field, value) => encodeURIComponent(`!${field}:"${value.replace(/(["\\])/g, '\\$1')}"`)
const BRIEF = 'select=' + encodeURIComponent('id,name,number,supertype,types,rarity,images.small,set.id,set.name,set.printedTotal,tcgplayer,cardmarket')
const TYPES = ['Colorless', 'Darkness', 'Dragon', 'Fairy', 'Fighting', 'Fire', 'Grass', 'Lightning', 'Metal', 'Psychic', 'Water']

/** [share of all requests, name, address]. `pool` is what there is to ask for. */
export const kindsOf = (pool) => [
  [45, 'card', () => `/v2/cards/${encodeURIComponent(popular(pool.cards))}`],
  [14, 'name', () => `/v2/cards?q=${exact('name', popular(pool.names))}&orderBy=-set.releaseDate%2Cnumber&pageSize=250&${BRIEF}`],
  [6, 'word', () => `/v2/cards?q=${encodeURIComponent('name:' + (popular(pool.names).match(/[A-Za-z]{3,}/) || ['mew'])[0])}&pageSize=36&${BRIEF}`],
  [12, 'set', () => `/v2/cards?q=${exact('set.id', popular(pool.sets).id)}&orderBy=number&pageSize=250&page=1&${BRIEF}`],
  [6, 'sets', () => '/v2/sets?orderBy=-releaseDate'],
  [5, 'page', () => `/v2/cards?page=${1 + Math.floor(Math.random() * Math.ceil(pool.cards.length / 250))}&pageSize=250`],
  [3, 'list', () => any(['/v2/types', '/v2/rarities', '/v2/subtypes', '/v2/supertypes'])],
  // Practically never the same twice, so nothing can be kept ready for it.
  [4, 'rare', () => `/v2/cards?q=${encodeURIComponent(`types:${any(TYPES)} hp:[${10 * Math.ceil(Math.random() * 20)} TO *] nationalPokedexNumbers:[${Math.ceil(Math.random() * 900)} TO *]`)}&orderBy=-tcgplayer.prices.holofoil.market&pageSize=36&${BRIEF}`],
  [4, 'japanese', () => (Math.random() < 0.6 ? `/ja/v2/cards/${encodeURIComponent(popular(pool.jaCards))}` : `/ja/v2/cards?q=${exact('set.id', popular(pool.jaSets).id)}&orderBy=number&pageSize=250&${BRIEF}`)],
  [1, 'missing', () => `/v2/cards/nothing-${Math.floor(Math.random() * 1e9)}`],
]

export function pickFrom(kinds) {
  let left = Math.random() * 100
  for (const kind of kinds) if ((left -= kind[0]) < 0) return kind
  return kinds[0]
}
