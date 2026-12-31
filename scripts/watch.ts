/**
 * Checks a live server the way a visitor meets it. Prints what is wrong and ends with code 1, or prints that all is well.
 * Usage: node scripts/watch.ts <address> [seconds between tries, 20 by default]
 */
const [address = '', pause = '20'] = process.argv.slice(2)
if (!address) throw new Error('Usage: node scripts/watch.ts <address> [seconds]')
const json = async (path: string): Promise<any> => {
  const response = await fetch(address.replace(/\/$/, '') + path, { signal: AbortSignal.timeout(15_000) })
  if (response.status !== 200) throw new Error(`${path} answers ${response.status}`)
  return response.json()
}

async function problem(): Promise<string | undefined> {
  try {
    const health = await json('/health')
    if (!(health.cards > 21_000)) return `Only ${health.cards} cards are loaded.`
    if ((await json('/v2/cards/base1-4')).data?.name !== 'Charizard') return 'A card has the wrong answer.'
    const old = Object.entries<any>(health.prices).filter(([, shop]) => shop.stale).map(([name, shop]) => `${name} (${shop.updatedAt ?? 'never updated'})`)
    if (old.length) return `Prices are too old: ${old.join(', ')}.`
  } catch (error) {
    const { message, cause } = error as Error & { cause?: { code?: string; message?: string } }
    return `The API does not answer properly: ${[message, cause?.code ?? cause?.message].filter(Boolean).join(', ')}.`
  }
}

// A release restarts the server, and connections get lost. Only a problem that stays is worth a message.
let found: string | undefined
for (let attempt = 1; attempt <= 5; attempt++) {
  found = await problem()
  if (!found) break
  if (attempt < 5) await new Promise((resolve) => setTimeout(resolve, Number(pause) * 1000))
}
console.log(found ?? 'All is well.')
if (found) process.exitCode = 1
