// What Caddy in front of a server passes on, and what it answers by itself. Usage, in Linux: node caddy.mjs <caddy>. What it said: ../out/caddy.txt
import { createServer, connect } from 'node:net'
import { spawn } from 'node:child_process'
import { writeFileSync, mkdtempSync } from 'node:fs'
const dir = mkdtempSync('/tmp/openptcg-caddy-'); let seen = ''
const back = createServer((s) => s.on('error', () => {}).on('data', (d) => { seen += d.toString('latin1'); s.write('HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\nok') })).listen(4396, '127.0.0.1')
writeFileSync(dir + '/Caddyfile', '{\n admin off\n auto_https off\n}\nhttp://:4395 {\n bind 127.0.0.1\n reverse_proxy 127.0.0.1:4396\n}\n')
const c = spawn(process.argv[2], ['run', '--config', dir + '/Caddyfile'], { stdio: 'ignore', env: { ...process.env, XDG_DATA_HOME: dir, XDG_CONFIG_HOME: dir } })
await new Promise((r) => setTimeout(r, 2000))
const get = (a = '/x', more = '') => `GET ${a} HTTP/1.1\r\nHost: x\r\n${more}Connection: close\r\n\r\n`
for (const [name, text] of Object.entries({ plain: get(), 'two Hosts': get('/x', 'Host: y\r\n'), 'strange Host': get().replace('Host: x', 'Host: a/b c'), 'HTTP/2.0': get().replace('/1.1', '/2.0'), 'HTTP/0.9': 'GET /x\r\n\r\n', 'HTTP/1.2': get().replace('/1.1', '/1.2'), 'line feeds': get().replaceAll('\r', ''), 'two lines': get('/x', 'X-A: 1\r\n 2\r\n'), 'length and pieces': get('/x', 'Content-Length: 3\r\nTransfer-Encoding: chunked\r\n').replace('GET', 'POST') + '0\r\n\r\n', 'lone %': get('/100%'), 'lone % in q': get('/x?q=%'), 'expects': get('/x', 'Expect: wonders\r\n'), 'empty lines': '\r\n\r\n' + get(), 'two spaces': get().replace('/x', ' /x'), 'gzip': get('/x', 'Transfer-Encoding: gzip\r\n'), 'gzip, chunked': get('/x', 'Transfer-Encoding: gzip, chunked\r\n') + '0\r\n\r\n', 'pieces in 1.0': 'GET /x HTTP/1.0\r\nTransfer-Encoding: chunked\r\n\r\n0\r\n\r\n', '% in the name': get('http://a%41/x'), '2,500 headers': get('/x', 'X:\r\n'.repeat(2500)), 'WebSocket': get('/x', 'Connection: Upgrade\r\nUpgrade: websocket\r\n'), 'no Host': get().replace('Host: x\r\n', ''), CONNECT: get().replace('GET', 'CONNECT') })) {
  seen = ''
  const answer = await new Promise((r) => { let t = ''; const s = connect(4395, '127.0.0.1', () => s.write(text)); s.setTimeout(1500, () => s.destroy()); s.on('data', (d) => (t += d)).on('error', () => {}).on('close', () => r(t)) })
  console.log(name.padEnd(18), JSON.stringify(answer.split('\r\n')[0]), '| passed on:', JSON.stringify(seen.split('\r\n').filter((l) => !/^(User-Agent|Via|X-Forwarded|Accept-Enc)/.test(l)).join(' ~ ')))
}
c.kill(); back.close(); process.exit()
