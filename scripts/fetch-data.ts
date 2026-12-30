/**
 * Downloads the open card data at a pinned commit, so every install gets the same cards.
 * DATA_SOURCE can point at a copy of that repository, for when the original is gone.
 */
import { mkdir, readFile, writeFile, rename } from 'node:fs/promises'
import { cardFile } from '../src/settings.ts'

const COMMIT = process.env.DATA_COMMIT ?? '90f27d0e14cefe48ccb2b8922a7a356b2fcf0072'
const BASE = (process.env.DATA_SOURCE ?? `https://raw.githubusercontent.com/PokemonTCG/pokemon-tcg-data/${COMMIT}`).replace(/\/$/, '')

/** Every file is a list. A copy of the repository may answer 200 with an error message instead, and saving that would stop every later start. */
async function getList(path: string): Promise<unknown[]> {
  for (let attempt = 1; ; attempt++) {
    try {
      const response = await fetch(`${BASE}/${path}`, { signal: AbortSignal.timeout(30_000) })
      if (!response.ok) throw new Error(`${response.status} for ${path}`)
      const list: unknown = await response.json()
      if (!Array.isArray(list) || list.length === 0) throw new Error(`Expected a list for ${path}, not ${JSON.stringify(list).slice(0, 100)}`)
      return list
    } catch (error) {
      if (attempt === 4) throw error
      await new Promise((resolve) => setTimeout(resolve, attempt * 1000))
    }
  }
}

export async function fetchData(): Promise<void> {
  const sets = (await getList('sets/en.json')) as { id: string }[]
  const cards: Record<string, unknown[]> = {}
  const queue = sets.map((set) => set.id)
  await Promise.all(Array.from({ length: 8 }, async () => {
    for (let id = queue.shift(); id; id = queue.shift()) cards[id] = await getList(`cards/en/${id}.json`)
  }))
  await mkdir(new URL('.', cardFile), { recursive: true })
  const temporary = new URL('base.json.tmp', cardFile)
  // In the order of the sets, not of the downloads, so that scripts always write the same files.
  await writeFile(temporary, JSON.stringify({ commit: COMMIT, sets, cards: Object.fromEntries(sets.map(({ id }) => [id, cards[id]])) }))
  await rename(temporary, cardFile)
  console.log(`Saved ${sets.length} sets and ${Object.values(cards).reduce((n, list) => n + list.length, 0)} cards`)
}

/** Downloads the cards only when they are absent or belong to another version. An older copy is better than no server. */
export async function ensureData(): Promise<void> {
  const saved = await readFile(cardFile, 'utf8').then((text) => (JSON.parse(text) as { commit?: string }).commit).catch(() => undefined)
  if (saved === COMMIT) return
  try {
    await fetchData()
  } catch (error) {
    if (saved === undefined) throw error
    console.error('The new card data could not be downloaded, so the older cards are served:', error)
  }
}

if (import.meta.main) await fetchData()
