/**
 * Runs the end-to-end tests in e2e/ against a real server, the way an app would use it.
 * Usage: npm run e2e                       starts a server here, with made-up prices so no shop is contacted
 *        npm run e2e -- https://my-server  tests a server that is already running. It only reads
 * With SERVER_COMMAND it starts that server instead of ours. See docs/testing.md.
 */
import { spawn } from 'node:child_process'
import { readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
let address = process.argv[2]
const closing: (() => unknown)[] = []
try {
  if (!address) {
    const { start } = await import('../test/server.ts')
    const server = await start({ after: (close) => { closing.push(close as () => unknown) } }, { FAKE_SHOPS: 'good', HISTORY: 'on', RATE_LIMIT: '0', MAX_VISITOR_MS: '0', SKIP_LIMIT_KEY: '' })
    await server.until(/Prices updated/)
    address = `http://localhost:${server.port}`
  }
  const files = (await readdir(join(root, 'e2e'))).filter((name) => name.endsWith('.test.ts')).map((name) => `e2e/${name}`)
  const tests = spawn(process.execPath, ['--test', ...files], { cwd: root, stdio: 'inherit', env: { ...process.env, E2E_URL: address } })
  process.exitCode = await new Promise<number>((resolve) => tests.once('exit', (code) => resolve(code ?? 1)))
} finally {
  for (const close of closing) await close()
}
