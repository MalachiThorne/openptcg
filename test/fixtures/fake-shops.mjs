// Loaded into the server with --import: stands in for the two price downloads, so tests never use the network.
const mode = process.env.FAKE_SHOPS
const reply = (body) => new Response(typeof body === 'string' ? body : JSON.stringify(body))
globalThis.setTimeout = ((real) => (run, ms, ...rest) => real(run, ms >= 1500 && ms <= 6000 && mode === 'down' ? 1 : ms, ...rest))(globalThis.setTimeout)
globalThis.fetch = async (input) => {
  const url = String(input)
  if (mode === 'down') throw new Error('network down')
  if (url.endsWith('last-updated.txt')) return reply(new Date().toISOString())
  if (url.endsWith('/groups')) return reply({ results: mode === 'empty' ? [] : [{ groupId: 1 }] })
  if (url.endsWith('/prices')) return reply({ results: [{ productId: 509879, subTypeName: 'Holofoil', lowPrice: 1, midPrice: 2, highPrice: 3, marketPrice: mode === 'nonsense' ? 'N/A' : 2.5, directLowPrice: null }] })
  if (mode === 'changed') return reply({ somethingElse: true })
  if (mode === 'nonsense') return reply({ createdAt: 'garbage', priceGuides: JSON.parse(process.env.FAKE_CARDMARKET) })
  return reply({ createdAt: new Date().toISOString(), priceGuides: mode === 'empty' ? [] : JSON.parse(process.env.FAKE_CARDMARKET ?? '[]') })
}
