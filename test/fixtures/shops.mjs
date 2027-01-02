// What the two made-up shops answer, whoever asks. fake-shops.mjs puts it inside our server, and test/server.ts serves it over HTTP to any other.
/** Modes in which both shops fail every time. */
export const BROKEN = ['down', 'cut short', 'broken off', 'a page', 'silent']
/** The same list, but the shop calls its main price something else. */
const renamed = (row) => Object.fromEntries(Object.entries(row).map(([key, value]) => [key.replace(/^(marketPrice|avg)$/, 'new_$1'), value]))

/** The status and text for an address. */
export function shopAnswer(path, mode, cardmarket) {
  const now = new Date(Date.now() - (mode === 'old' ? 10 : 0) * 24 * 60 * 60 * 1000).toISOString()
  const tcgplayer = { productId: 509879, subTypeName: 'Holofoil', lowPrice: mode === 'nonsense' ? 'N/A' : 1, midPrice: 2, highPrice: 3, marketPrice: 2.5, directLowPrice: null }
  const good = (body) => ({ status: 200, text: typeof body === 'string' ? body : JSON.stringify(body) })
  if (mode === 'a page') return good('<!doctype html><title>Back soon</title>')
  if (path.endsWith('last-updated.txt')) return good(now)
  if (path.endsWith('/groups')) return good({ results: mode === 'empty' ? [] : [{ groupId: 1 }] })
  if (path.endsWith('/prices')) return good({ results: [mode === 'renamed' ? renamed(tcgplayer) : tcgplayer] })
  if (mode === 'cardmarket-down') return { status: 503, text: '' }
  if (mode === 'changed') return good({ somethingElse: true })
  if (mode === 'nonsense') return good({ createdAt: 'garbage', priceGuides: cardmarket })
  return good({ createdAt: now, priceGuides: mode === 'empty' ? [] : mode === 'renamed' ? cardmarket.map(renamed) : cardmarket })
}
