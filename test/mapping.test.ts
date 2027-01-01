import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { test } from 'node:test'
import { copyProject } from './project.ts'

test('a card has a reverse holo when TCGdex says so, in either form, or TCGplayer lists one', async (t) => {
  const names = ['Listed', 'Older', 'Shop', 'Neither', 'Denied']
  const set = { id: 'x1', name: 'Example', series: 'X', total: 5, legalities: {}, releaseDate: '2020/01/01', updatedAt: '', images: {} }
  const project = await copyProject(t, { sets: [set], cards: { x1: names.map((name, i) => ({ id: `x1-${i + 1}`, name, number: String(i + 1), supertype: 'Trainer', images: {} })) } })
  const variants = [`[{ type: 'normal' }, { type: 'reverse' }]`, '{ normal: true, reverse: true }', 'undefined', `[{ type: 'normal' }]`, '{ normal: true, reverse: false }']
  const price = (productId: number, subTypeName: string) => ({ productId, subTypeName, marketPrice: 1 })
  const files: Record<string, string> = {
    'clone/data/X.ts': `const serie = { id: 'x', name: { en: 'X' } }`,
    'clone/data/X/Example.ts': `const set = { id: 'x1', name: { en: 'Example' }, serie: serie, releaseDate: '2020-01-01' }`,
    ...Object.fromEntries(names.map((name, i) => [`clone/data/X/Example/${i + 1}.ts`, `const card = { set: Set, name: { en: '${name}' }, category: 'Trainer', variants: ${variants[i]} }`])),
    'shops/groups.json': JSON.stringify({ results: [{ groupId: 7, name: 'Example', publishedOn: '2020-01-01T00:00:00' }] }),
    'shops/tp_7.json': JSON.stringify({ results: names.map((name, i) => ({ productId: 101 + i, name, imageCount: 1, extendedData: [{ name: 'Number', value: `${i + 1}/5` }] })) }),
    'shops/tp_7_prices.json': JSON.stringify({ results: [...names.map((_, i) => price(101 + i, 'Normal')), price(103, 'Reverse Holofoil')] }),
    'shops/cm_products.json': JSON.stringify({ products: [] }),
  }
  for (const [name, text] of Object.entries(files)) {
    await mkdir(join(project, name, '..'), { recursive: true })
    await writeFile(join(project, name), text)
  }
  const run = spawnSync(process.execPath, ['scripts/build-mapping.ts', join(project, 'clone'), join(project, 'shops')], { cwd: project, encoding: 'utf8' })
  assert.equal(run.status, 0, run.stderr)
  const links = JSON.parse(await readFile(join(project, 'mapping/links.json'), 'utf8')) as Record<string, { tp?: number; reverse?: 1 }>
  assert.deepEqual(names.map((_, i) => links[`x1-${i + 1}`]?.tp), [101, 102, 103, 104, 105])
  assert.deepEqual(names.filter((_, i) => links[`x1-${i + 1}`]?.reverse), ['Listed', 'Older', 'Shop'])
})
