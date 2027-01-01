import { readFile, readdir } from 'node:fs/promises'
import { cardFile, root } from './settings.ts'
import { unknownFormat } from './legality.ts'
import { buildStore, type Corrections, type Dataset, type Images, type Store } from './store.ts'
import type { PriceLink } from './types.ts'

const read = async <T>(url: URL) => JSON.parse(await readFile(url, 'utf8')) as T

/** Every JSON file in a folder, in name order. */
async function readFolder<T>(folder: string): Promise<T[]> {
  const names = (await readdir(new URL(folder, root)).catch(() => [])).filter((name) => name.endsWith('.json')).sort()
  return Promise.all(names.map((name) => read<T>(new URL(folder + name, root)).catch((error: Error) => { throw new Error(`${folder}${name}: ${error.message}`) })))
}

/** Cards the base data lacks: extra/ was saved by hand, and imported/ is written by scripts/sync.ts. */
export async function loadCards(folders = ['imported/', 'extra/']): Promise<{ datasets: Dataset[]; links: Record<string, PriceLink> }> {
  const base = await read<Dataset>(cardFile).catch((error: NodeJS.ErrnoException) => {
    throw error.code === 'ENOENT' ? new Error('No card data yet. Run "npm run data" first.') : error
  })
  const extras = (await Promise.all(folders.map((folder) => readFolder<Dataset & { links?: Record<string, PriceLink> }>(folder)))).flat()
  const links = await read<Record<string, PriceLink>>(new URL('mapping/links.json', root))
  for (const extra of extras) for (const [id, link] of Object.entries(extra.links ?? {})) links[id] = { ...links[id], ...link }
  return { datasets: [base, ...extras], links }
}

/** Facts filled in by script come first, so a correction made by hand wins. The script itself passes the facts it just found. */
export const loadCorrections = async (facts?: Corrections): Promise<Corrections[]> => [facts ?? await read<Corrections>(new URL('mapping/facts.json', root)), await read<Corrections>(new URL('mapping/pictures.json', root)), ...(await readFolder<Corrections>('corrections/'))]

export async function loadStore(images: Images, folders?: string[]): Promise<Store> {
  const { datasets, links } = await loadCards(folders)
  return buildStore(datasets, links, images, await loadCorrections())
}

/** Japanese cards, written by scripts/sync-japanese.ts. A store of their own, so that no English answer can contain one. */
export const loadJapanese = async (): Promise<Store> => buildStore(await readFolder<Dataset>('imported/ja/'), {}, 'original', [], unknownFormat)
