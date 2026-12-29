import { readFile, readdir } from 'node:fs/promises'
import { cardFile, root } from './settings.ts'
import { buildStore, type Corrections, type Dataset, type Images, type Store } from './store.ts'
import type { PriceLink } from './types.ts'

const read = async <T>(url: URL) => JSON.parse(await readFile(url, 'utf8')) as T

/** Every JSON file in a folder, in name order. */
async function readFolder<T>(folder: string): Promise<T[]> {
  const names = (await readdir(new URL(folder, root)).catch(() => [])).filter((name) => name.endsWith('.json')).sort()
  return Promise.all(names.map((name) => read<T>(new URL(folder + name, root)).catch((error: Error) => { throw new Error(`${folder}${name}: ${error.message}`) })))
}

/** Base data first, then every file in extra/, so new sets win. */
export async function loadCards(): Promise<{ datasets: Dataset[]; links: Record<string, PriceLink> }> {
  const base = await read<Dataset>(cardFile).catch((error: NodeJS.ErrnoException) => {
    throw error.code === 'ENOENT' ? new Error('No card data yet. Run "npm run data" first.') : error
  })
  const extras = await readFolder<Dataset & { links?: Record<string, PriceLink> }>('extra/')
  const links = Object.assign(await read<Record<string, PriceLink>>(new URL('mapping/links.json', root)), ...extras.map((extra) => extra.links ?? {})) as Record<string, PriceLink>
  return { datasets: [base, ...extras], links }
}

/** Facts filled in by script come first, so a correction made by hand wins. */
export const loadCorrections = async (): Promise<Corrections[]> => [await read<Corrections>(new URL('mapping/facts.json', root)), ...(await readFolder<Corrections>('corrections/'))]

export async function loadStore(images: Images): Promise<Store> {
  const { datasets, links } = await loadCards()
  return buildStore(datasets, links, images, await loadCorrections())
}
