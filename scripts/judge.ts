/**
 * Does another server, in any language, do what this one does? Runs every test that only looks from the outside against it.
 * Usage: npm run judge -- "./openptcg"            the command that starts it, from this folder. docs/testing.md says what it has to understand
 *        npm run judge -- "node src/server.ts"    our own, as a check of the tests themselves
 * For a server that is already running: npm run e2e -- <address>
 */
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const command = process.argv.slice(2).join(' ')
if (!command) throw new Error('Usage: npm run judge -- "<command that starts the server>"')
const run = (...args: string[]) => new Promise<boolean>((done) => {
  spawn(process.execPath, args, { cwd: fileURLToPath(new URL('..', import.meta.url)), stdio: 'inherit', env: { ...process.env, SERVER_COMMAND: command } }).on('exit', (code) => done(code === 0))
})
const answers = await run('scripts/e2e.ts')
const trouble = await run('--test', ...['server', 'downloads', 'limits', 'reliability'].map((name) => `test/${name}.test.ts`))
console.log(answers && trouble ? 'This server does what ours does, as far as it can be seen from outside.' : 'This server does not do everything ours does. The differences are above.')
if (!answers || !trouble) process.exitCode = 1
