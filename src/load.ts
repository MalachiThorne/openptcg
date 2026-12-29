import { readFile, readdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { buildStore, type Dataset, type Images, type Store } from './store.ts'
import type { PriceLink } from './types.ts'

const root = new URL('../', import.meta.url)
/** Holds the downloaded cards and the saved prices. */
export const dataDir = process.env.DATA_DIR ? pathToFileURL(resolve(process.env.DATA_DIR) + '/') : new URL('data/', root)
const read = async <T>(url: URL) => JSON.parse(await readFile(url, 'utf8')) as T

/** Base data first, then every file in extra/ in name order, so corrections and new sets win. */
export async function loadStore(images: Images): Promise<Store> {
  const base = await read<Dataset>(new URL('base.json', dataDir)).catch((error: NodeJS.ErrnoException) => {
    throw error.code === 'ENOENT' ? new Error('No card data yet. Run "npm run data" first.') : error
  })
  const names = (await readdir(new URL('extra/', root)).catch(() => [])).filter((name) => name.endsWith('.json')).sort()
  const extras = await Promise.all(names.map((name) => read<Dataset & { links?: Record<string, PriceLink> }>(new URL(`extra/${name}`, root))))
  const links = Object.assign(await read<Record<string, PriceLink>>(new URL('mapping/links.json', root)), ...extras.map((extra) => extra.links ?? {})) as Record<string, PriceLink>
  return buildStore([base, ...extras], links, images)
}
