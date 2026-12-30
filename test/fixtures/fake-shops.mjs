// Loaded into the server with --import: stands in for the two price downloads, so tests never use the network.
const mode = process.env.FAKE_SHOPS
const reply = (body) => new Response(typeof body === 'string' ? body : JSON.stringify(body))
globalThis.setTimeout = ((real) => (run, ms, ...rest) => real(run, ms >= 1500 && ms <= 6000 && mode === 'down' ? 1 : ms, ...rest))(globalThis.setTimeout)
const cardmarket = JSON.parse(process.env.FAKE_CARDMARKET ?? '[]')
const tcgplayer = { productId: 509879, subTypeName: 'Holofoil', lowPrice: mode === 'nonsense' ? 'N/A' : 1, midPrice: 2, highPrice: 3, marketPrice: 2.5, directLowPrice: null }
/** The same list, but the shop calls its main price something else. */
const renamed = (row) => Object.fromEntries(Object.entries(row).map(([key, value]) => [key.replace(/^(marketPrice|avg)$/, 'new_$1'), value]))
globalThis.fetch = async (input) => {
  const url = String(input)
  if (mode === 'down') throw new Error('network down')
  if (url.endsWith('last-updated.txt')) return reply(new Date().toISOString())
  if (url.endsWith('/groups')) return reply({ results: mode === 'empty' ? [] : [{ groupId: 1 }] })
  if (url.endsWith('/prices')) return reply({ results: [mode === 'renamed' ? renamed(tcgplayer) : tcgplayer] })
  if (mode === 'changed') return reply({ somethingElse: true })
  if (mode === 'nonsense') return reply({ createdAt: 'garbage', priceGuides: cardmarket })
  return reply({ createdAt: new Date().toISOString(), priceGuides: mode === 'empty' ? [] : mode === 'renamed' ? cardmarket.map(renamed) : cardmarket })
}
