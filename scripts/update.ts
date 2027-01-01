/**
 * Brings the card data up to date: new cards, price links and missing facts. Then lists what is still missing.
 * Usage: node scripts/update.ts
 * Downloads TCGdex and the shops' product lists to data/, and changes only imported/ and mapping/.
 */
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const path = (relative: string) => fileURLToPath(new URL(relative, import.meta.url))
const clone = path('../data/tcgdex'), shops = path('../data/shops')
const run = (command: string, ...args: string[]) => execFileSync(command, args, { stdio: ['ignore', 'inherit', 'inherit'] })

// Without "--git-dir", git would use the project around the folder when the folder is not a clone, and move that to another commit.
const git = (...args: string[]) => run('git', '-C', clone, '--git-dir', '.git', ...args)
if (existsSync(join(clone, '.git'))) {
  git('fetch', '-q', '--depth', '1', 'origin', 'HEAD')
  git('checkout', '-q', '--detach', 'FETCH_HEAD')
} else run('git', 'clone', '-q', '--depth', '1', 'https://github.com/tcgdex/cards-database', clone)
await rm(shops, { recursive: true, force: true })

console.log('## New cards\n')
run(process.execPath, path('sync.ts'), clone, shops)
console.log('\n## Japanese cards\n')
run(process.execPath, path('sync-japanese.ts'), clone, shops)
console.log('\n## Price links\n')
run(process.execPath, path('build-mapping.ts'), clone, shops)
run(process.execPath, path('fill-gaps.ts'), clone, shops)
console.log('\n## Pictures\n')
run(process.execPath, path('pictures.ts'))
console.log('\n## Still missing\n')
run(process.execPath, path('coverage.ts'), shops)
