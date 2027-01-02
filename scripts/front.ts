/** Starts the web server as deploy/oracle/server.yaml sets it up, with a certificate of its own instead of a real one. For the load test and the tests. */
import { spawn, type ChildProcess } from 'node:child_process'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { createServer, type AddressInfo } from 'node:net'
import { join } from 'node:path'
import { connect } from 'node:tls'
import { parse } from 'yaml'

export type Front = { address: string; key: string; process: ChildProcess; stop(): Promise<void> }
type Setup = { write_files: { path: string; content: string }[] }

/** A file that the new server would get, such as "Caddyfile". */
export async function serverFile(name: string): Promise<string> {
  const setup = parse(await readFile(new URL('../deploy/oracle/server.yaml', import.meta.url), 'utf8')) as Setup
  const file = setup.write_files.find(({ path }) => path === `/opt/openptcg/${name}`)
  if (!file) throw new Error(`deploy/oracle/server.yaml has no ${name}`)
  return file.content
}

const freePort = () => new Promise<number>((resolve) => {
  const server = createServer().listen(0, () => { const { port } = server.address() as AddressInfo; server.close(() => resolve(port)) })
})

const opens = (port: number) => new Promise<boolean>((resolve) => {
  const socket = connect({ port, host: 'localhost', servername: 'localhost', rejectUnauthorized: false }, () => { socket.destroy(); resolve(true) }).on('error', () => resolve(false))
})

/**
 * `api` is the address of the API, and `cloudflare` the addresses that count as Cloudflare's. Without them the web server is set up as if Cloudflare was not in front.
 * `cores` are the processor cores it may use, which only Linux can limit.
 */
export async function startFront({ api, folder, cores, cloudflare = [] }: { api: string; folder: string; cores?: string | undefined; cloudflare?: string[] }): Promise<Front> {
  const caddy = process.env.CADDY || 'caddy', key = 'k'.repeat(32)
  const [port, other] = [await freePort(), await freePort()]
  const caddyfile = (await serverFile('Caddyfile'))
    .replace(/^\{\n/, `{\n  admin off\n  local_certs\n  skip_install_trust\n  auto_https disable_redirects\n  http_port ${other}\n  storage file_system "${join(folder, 'certificates').replaceAll('\\', '/')}"\n`)
    .replace('DOMAIN_HERE {', `https://localhost:${port} {`)
    .replace('api:3000', new URL(api).host)
  await mkdir(join(folder, 'cloudflare'), { recursive: true })
  await writeFile(join(folder, 'Caddyfile'), caddyfile)
  if (cloudflare.length) await writeFile(join(folder, 'cloudflare/visitors'), `import visitors_from_cloudflare ${key} ${cloudflare.join(' ')}\n`)
  const settings = (parse(await serverFile('compose.yaml'), { merge: true }) as { services: { web: { environment?: Record<string, string> } } }).services.web.environment
  const command = [caddy, 'run', '--config', join(folder, 'Caddyfile')]
  const [program, ...args] = cores ? ['taskset', '-c', cores, ...command] : command
  const child = spawn(program!, args, { stdio: ['ignore', 'ignore', 'pipe'], env: { ...process.env, ...settings } })
  const closed = new Promise<void>((resolve) => child.once('close', () => resolve()))
  let log = ''
  await new Promise<void>((resolve, reject) => {
    child.stderr.on('data', (chunk) => { if (log.length < 100_000) log += chunk; if (log.includes('serving initial configuration') && log.includes('certificate obtained successfully')) resolve() })
    child.once('error', () => reject(new Error('Caddy is missing. Get it from https://caddyserver.com/docs/install, or set CADDY to where it is')))
    child.once('exit', (code) => reject(new Error(`Caddy stopped with code ${code}:\n${log}`)))
  })
  // It says so a moment before it can use the certificate.
  for (let attempt = 1; !await opens(port); attempt++) {
    if (attempt === 100) { child.kill(); throw new Error(`Caddy takes no connections:\n${log}`) }
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
  return { address: `https://localhost:${port}`, key, process: child, stop: async () => { child.kill(); await closed } }
}
