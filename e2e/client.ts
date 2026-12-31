/** Talks to the server under test. Set by scripts/e2e.ts. */
import { setTimeout as sleep } from 'node:timers/promises'

if (!process.env.E2E_URL) throw new Error('Start these tests with: npm run e2e')
export const address = process.env.E2E_URL.replace(/\/$/, '')

const key = process.env.SKIP_LIMIT_KEY
if (key) {
  const response = await fetch(address + '/v2/types', { headers: { 'X-Skip-Limit-Key': key }, signal: AbortSignal.timeout(30_000) })
  await response.body?.cancel()
  // With the limit on, these tests would take over half an hour.
  if (response.status === 429 || response.headers.has('ratelimit-limit')) throw new Error('The server limits these tests, so it has another SKIP_LIMIT_KEY or none')
}

/** A public server may limit requests, so this waits when it is asked to. */
export async function get(path: string, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers)
  if (key) headers.set('X-Skip-Limit-Key', key)
  for (let attempt = 1; ; attempt++) {
    const response = await fetch(address + path, { redirect: 'manual', signal: AbortSignal.timeout(30_000), ...init, headers })
    if (response.status !== 429 || attempt === 5) return response
    await response.body?.cancel()
    await sleep(Number(response.headers.get('retry-after') ?? 5) * 1000)
  }
}

export async function json(path: string): Promise<any> {
  const response = await get(path)
  if (response.status !== 200) throw new Error(`${response.status} from ${path}: ${await response.text()}`)
  return response.json()
}

export const search = (q: string, more = '') => json(`/v2/cards?q=${encodeURIComponent(q)}${more}`)

/** Every item of a list, the way an app downloads it: page by page until all have arrived. */
export async function everything(path: string): Promise<any[]> {
  const items: any[] = []
  for (let page = 1; ; page++) {
    const answer = await json(`${path}?page=${page}&pageSize=250`)
    items.push(...answer.data)
    if (answer.count === 0 || items.length >= answer.totalCount) return items
  }
}
