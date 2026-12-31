/** Reads card files from a local clone of tcgdex/cards-database (MIT). */
import { existsSync } from 'node:fs'
import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import ts from 'typescript'

/** Asian cards are in a folder of their own, because their sets are not the English ones. */
const FOLDERS = { en: 'data', ja: 'data-asia' } as const
export type Language = keyof typeof FOLDERS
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
  abilities?: { type?: string; name: Text; effect?: Text }[]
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
export type DexSet = { id: string; serie: string; serieName: string; name: string; releaseDate: string; official: number; code?: string; group?: number; cards: DexCard[] }

/** Turns a literal into data. Anything that would have to be run, such as a function call, is refused. */
function literal(node: ts.Expression, file: string): unknown {
  if (ts.isStringLiteralLike(node)) return node.text
  if (ts.isNumericLiteral(node)) return Number(node.text)
  if (ts.isPrefixUnaryExpression(node) && node.operator === ts.SyntaxKind.MinusToken && ts.isNumericLiteral(node.operand)) return -Number(node.operand.text)
  if (node.kind === ts.SyntaxKind.TrueKeyword) return true
  if (node.kind === ts.SyntaxKind.FalseKeyword) return false
  if (node.kind === ts.SyntaxKind.NullKeyword) return null
  if (ts.isIdentifier(node) && node.text === 'undefined') return undefined
  if (ts.isAsExpression(node) || ts.isSatisfiesExpression(node) || ts.isParenthesizedExpression(node)) return literal(node.expression, file)
  if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken) {
    const parts = [literal(node.left, file), literal(node.right, file)]
    if (parts.every((part) => typeof part === 'string')) return parts.join('')
  }
  if (ts.isArrayLiteralExpression(node)) return node.elements.map((element) => literal(element, file))
  if (ts.isObjectLiteralExpression(node)) {
    return Object.fromEntries(node.properties.flatMap((property) => {
      // "set: Set" and "serie: Serie" point at another file, which the folder already tells us.
      if (ts.isShorthandPropertyAssignment(property) && (property.name.text === 'set' || property.name.text === 'serie')) return []
      if (!ts.isPropertyAssignment(property) || ts.isComputedPropertyName(property.name)) throw new Error(`${file}: expected plain data, found ${property.getText()}`)
      const name = property.name.text
      if ((name === 'set' || name === 'serie') && ts.isIdentifier(property.initializer)) return []
      return [[name, literal(property.initializer, file)]]
    }))
  }
  throw new Error(`${file}: expected plain data, found ${node.getText().slice(0, 80)}`)
}

/** Each file is "const card: Card = { ... }". It is only parsed, never run, because anyone can propose changes to that repository. */
export function parseSource(text: string, file: string): DexSource {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true)
  for (const statement of source.statements) {
    if (!ts.isVariableStatement(statement)) continue
    const value = statement.declarationList.declarations[0]?.initializer
    if (value) return literal(value, file) as DexSource
  }
  throw new Error(`${file}: no data found`)
}
const read = async (file: string) => parseSource(await readFile(file, 'utf8'), file)

/** The sets and cards that have a name in this language. */
export async function loadTcgdex(clone: string, language: Language = 'en'): Promise<DexSet[]> {
  const root = join(clone, FOLDERS[language])
  const sets: DexSet[] = []
  for (const serie of await readdir(root, { withFileTypes: true })) {
    if (!serie.isDirectory() || serie.name.includes('Pocket')) continue
    const serieInfo = await read(join(root, `${serie.name}.ts`))
    const serieName = serieInfo.name[language]
    if (!serieName) continue
    for (const file of await readdir(join(root, serie.name))) {
      if (!file.endsWith('.ts')) continue
      const info = await read(join(root, serie.name, file))
      const setName = info.name[language]
      if (!setName) continue
      const folder = join(root, serie.name, file.slice(0, -3))
      const files = existsSync(folder) ? (await readdir(folder)).filter((f) => f.endsWith('.ts')) : []
      const cards = await Promise.all(files.map(async (f) => {
        const card = await read(join(folder, f))
        return { ...card, number: f.slice(0, -3), name: card.name[language] ?? '' }
      }))
      const date = typeof info.releaseDate === 'string' ? info.releaseDate : info.releaseDate?.[language] ?? ''
      sets.push({
        id: info.id!, serie: serieInfo.id!, serieName, name: setName, releaseDate: date.replaceAll('-', '/'),
        official: info.cardCount?.official ?? cards.length, code: info.abbreviations?.official ?? info.tcgOnline,
        group: typeof info.thirdParty?.tcgplayer === 'number' ? info.thirdParty.tcgplayer : undefined,
        cards: cards.filter((c) => c.name).sort((a, b) => a.number.localeCompare(b.number, 'en', { numeric: true })),
      })
    }
  }
  return sets
}
