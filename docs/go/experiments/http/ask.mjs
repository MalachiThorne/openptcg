// Sends the same raw requests to several servers. Usage: node ask.mjs name=port ...
import { connect } from 'node:net'
const servers = process.argv.slice(2).map((s) => s.split('='))
const H = 'Host: x\r\n', get = (a, more = '') => `GET ${a} HTTP/1.1\r\n${H}${more}Connection: close\r\n\r\n`
const asks = {
  'one card': get('/v2/cards/base1-4'), 'double slashes, slash at the end': get('/v2//cards/base1-4/'), 'dot segments': get('/x/../v2/cards/base1-4'), 'an escaped letter': get('/v2/cards/base1%2D4'),
  'an escaped slash in an ID': get('/v2/cards/a%2Fb'), 'a lone % in the path': get('/v2/cards/100%'), 'a lone % in q': get('/v2/cards?q=name:%&pageSize=1'), 'a semicolon in q': get('/v2/cards?q=name:mew;x&pageSize=1'),
  'bad UTF-8 in the path': get('/v2/cards/%FF'), 'raw é in q': Buffer.from(get('/v2/cards?q=name:pokédex&pageSize=1&select=id')), 'backslash': get('/v2\\cards\\base1-4'), 'the address //': get('//'), 'a full address': get('http://x/v2/cards/base1-4'),
  'HEAD': get('/v2/cards/base1-4').replace('GET', 'HEAD'), 'OPTIONS': get('/v2/cards').replace('GET', 'OPTIONS'), 'POST': get('/v2/cards').replace('GET', 'POST'), 'POST elsewhere': get('/nothing').replace('GET', 'POST'), 'an unknown method': get('/v2/cards').replace('GET', 'FOO'),
  'unknown address': get('/nothing'), 'no Host': 'GET /v2/types HTTP/1.1\r\nConnection: close\r\n\r\n', 'HTTP/1.0': 'GET /v2/cards/base1-4 HTTP/1.0\r\n\r\n', 'not HTTP': 'hello\r\n\r\n', 'a bad header': get('/v2/types', 'a b: c\r\n'),
  '15 KB address': get('/v2/cards?q=' + 'a'.repeat(15000)), '17 KB address': get('/v2/cards?q=' + 'a'.repeat(17000)), '40 KB header': get('/v2/types', `X-A: ${'a'.repeat(40000)}\r\n`), 'GET with a body': get('/v2/cards/base1-4', 'Content-Length: 3\r\n') + 'abc', 'space in the address': get('/v2/cards?q=name:mr mime'),
}
const ask = (port, text) => new Promise((done) => { const s = connect(port, '127.0.0.1'); let got = ''; s.setEncoding('latin1'); s.on('data', (d) => (got += d)); s.on('error', (e) => done('ERROR ' + e.code)); s.on('close', () => done(got || 'closed without an answer')); s.setTimeout(4000, () => { got += ' [left open]'; s.destroy() }); s.write(text) })
await Promise.all(Object.entries(asks).map(async ([name, text]) => { asks[name] = await Promise.all(servers.map(([, port]) => ask(port, text))) }))
for (const [name, answers] of Object.entries(asks)) { console.log('\n' + name); answers.forEach((a, i) => { const [head, body = ''] = a.split('\r\n\r\n'), t = /content-type: ([^;\r]*)/i.exec(head)?.[1]; console.log('  ', servers[i][0].padEnd(6), head.split('\r\n')[0], '|', t ?? '-', '|', body.slice(0, 90).replace(/\s+/g, ' ')) }) }
if (process.env.HEADERS) for (const [, port] of servers) console.log(await ask(port, get('/v2/types', 'Accept-Encoding: gzip\r\n').replace('Connection: close\r\n', '')))
