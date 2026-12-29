/** Reads card files from a local clone of tcgdex/cards-database (MIT). */
import { existsSync } from 'node:fs'
import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { runInNewContext } from 'node:vm'

type Text = Record<string, string | undefined>
type Shops = { tcgplayer?: unknown; cardmarket?: unknown }
export type DexSource = {
  id?: string
  name: Text
  illustrator?: string
  rarity?: string
  category?: 'Pokemon' | 'Trainer' | 'Energy'
  dexId?: number[]
  hp?: number
  types?: string[]
  evolveFrom?: Text
  stage?: string
  suffix?: string
  trainerType?: string
  energyType?: string
  regulationMark?: string
  effect?: Text
  description?: Text
  abilities?: { type: string; name: Text; effect: Text }[]
  attacks?: { cost?: string[]; name: Text; effect?: Text; damage?: number | string }[]
  weaknesses?: { type: string; value?: string }[]
  resistances?: { type: string; value?: string }[]
  retreat?: number
  variants?: { type: string; subtype?: string; size?: string; stamp?: string[]; foil?: string; thirdParty?: Shops }[] | Record<string, boolean>
  thirdParty?: Shops
  releaseDate?: string | Text
  cardCount?: { official: number }
  tcgOnline?: string
  abbreviations?: { official?: string }
}
export type DexCard = Omit<DexSource, 'name'> & { number: string; name: string }
export type DexSet = { id: string; serie: string; serieName: string; name: string; releaseDate: string; official: number; code?: string; cards: DexCard[] }

/** Each file is one object literal plus imports. Evaluate just the literal, with no access to Node. */
async function read(file: string): Promise<DexSource> {
  const source = (await readFile(file, 'utf8'))
    .replace(/^\s*import .*$/gm, '')
    .replace(/^\s*(set|serie)\s*:\s*\w+\s*,?\s*$/gm, '')
    .replace(/export default\s+(\w+)\s*;?/, '$1')
    .replace(/const (\w+)\s*:\s*\w+\s*=/g, 'var $1 =')
  return runInNewContext(source, Object.create(null), { timeout: 1000 }) as DexSource
}

export async function loadTcgdex(clone: string, only?: string): Promise<DexSet[]> {
  const root = join(clone, 'data')
  const sets: DexSet[] = []
  for (const serie of await readdir(root, { withFileTypes: true })) {
    if (!serie.isDirectory() || serie.name.includes('Pocket')) continue
    const serieInfo = await read(join(root, `${serie.name}.ts`))
    for (const file of await readdir(join(root, serie.name))) {
      if (!file.endsWith('.ts')) continue
      const info = await read(join(root, serie.name, file))
      if (!info.name.en || (only && info.id !== only)) continue
      const folder = join(root, serie.name, file.slice(0, -3))
      const files = existsSync(folder) ? (await readdir(folder)).filter((f) => f.endsWith('.ts')) : []
      const cards = await Promise.all(files.map(async (f) => {
        const card = await read(join(folder, f))
        return { ...card, number: f.slice(0, -3), name: card.name.en ?? '' }
      }))
      const date = typeof info.releaseDate === 'string' ? info.releaseDate : info.releaseDate?.en ?? ''
      sets.push({
        id: info.id!, serie: serieInfo.id!, serieName: serieInfo.name.en!, name: info.name.en, releaseDate: date.replaceAll('-', '/'),
        official: info.cardCount?.official ?? cards.length, code: info.abbreviations?.official ?? info.tcgOnline,
        cards: cards.filter((c) => c.name).sort((a, b) => a.number.localeCompare(b.number, 'en', { numeric: true })),
      })
    }
  }
  return sets
}
