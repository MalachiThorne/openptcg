/**
 * Builds the Docker image and uses it the way an owner does: starts it, asks it from the outside, runs all end-to-end tests and the original API's own Python library against it, and stops it.
 * Usage: node scripts/image.ts     needs Docker. The Python library is left out when it is not installed: pip install pokemontcgsdk==3.4.0
 */
import { spawnSync, type SpawnSyncOptions } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
const IMAGE = 'openptcg-check', name = `${IMAGE}-${process.pid}`
function run(command: string, args: string[], options: SpawnSyncOptions = { stdio: 'inherit' }): string {
  const { status, stdout, error } = spawnSync(command, args, { cwd: root, encoding: 'utf8', ...options })
  if (status !== 0) throw new Error(`"${command} ${args.join(' ')}" failed: ${error?.message ?? `code ${status}`}`)
  return String(stdout ?? '').trim()
}
const quiet: SpawnSyncOptions = { stdio: ['ignore', 'pipe', 'inherit'] }
const node = (...args: string[]) => run(process.execPath, args)

/** Docker takes a second or two to say where a container that it has just started can be reached. */
async function portOf(container: string): Promise<string> {
  for (let attempt = 0; attempt < 40; attempt++) {
    const port = String(spawnSync('docker', ['port', container, '3000'], { encoding: 'utf8' }).stdout ?? '').split('\n')[0]!.trim()
    if (port) return port
    await new Promise((resolve) => setTimeout(resolve, 250))
  }
  throw new Error('Docker did not say within 10 seconds where the container can be reached. It may have stopped, see below')
}

run('docker', ['build', '-t', IMAGE, '--build-arg', 'VERSION=check', '.'])
try {
  // Any free port, because 3000 may be taken by a server of yours.
  run('docker', ['run', '-d', '-p', '127.0.0.1::3000', '-e', 'PRICES=off', '-e', 'MAX_SEARCH_MS=10000', '-v', '/app/prices', '--name', name, IMAGE], quiet)
  const address = `http://${await portOf(name)}`
  node('scripts/smoke.ts', address, 'check')
  node('scripts/e2e.ts', address)
  const python = ['python3', 'python'].find((command) => spawnSync(command, ['-c', 'import pokemontcgsdk']).status === 0)
  if (python) run(python, ['e2e/python_sdk.py', address])
  else if (process.env.CI) throw new Error('The Python library is missing')
  else console.log('Left out: the Python library, because it is not installed')
  run('docker', ['exec', name, 'sh', '-c', 'touch /app/prices/test && rm /app/prices/test'])
  run('docker', ['stop', name], quiet)
  const code = run('docker', ['inspect', '-f', '{{.State.ExitCode}}', name], quiet)
  if (code !== '0') throw new Error(`The image did not stop politely: code ${code}`)
  console.log('The image works')
} catch (error) {
  spawnSync('docker', ['logs', '--tail', '50', name], { stdio: 'inherit' })
  throw error
} finally {
  spawnSync('docker', ['rm', '-f', '-v', name], { stdio: 'ignore' })
  spawnSync('docker', ['rmi', IMAGE], { stdio: 'ignore' })
}
