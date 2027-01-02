// 300,000 odd addresses and what today's server reads in each. Usage: node js.mjs <out folder>
import { writeFileSync } from 'node:fs'
const parts = ['/', '/', '//', '.', '..', '%2e', '%2E', '%2f', '%5C', '\\', '?', '&', '&', '=', '=', '+', ';', '#', '%', '%zz', '%4', 'a', 'v2', 'cards', 'q', 'é', 'Ã', '%C3%A9', '%C3', '%E3%81', '%E3%81%82', '%F0%9F%98%80', '%ED%A0%80', '%C0%AF', '%EF%BB%BF', '%00', '%0A', '%20', ':', '*', '"', "'", '<', '{', '|', '^', '`', '[', '~', '%25', '%2B', '%26', '%3D', '-', '1']
let seed = 7; const any = (n) => (seed = (seed * 48271) % 2147483647) % n
const read = (address) => { try { const u = new URL(address, 'http://localhost'); return [u.pathname.split('/').filter(Boolean).map(decodeURIComponent), [...u.searchParams]] } catch (e) { return e instanceof URIError ? 'URIError' : 'bad address' } }
const rows = []
for (let i = 0; i < 300000; i++) { let a = '/' + ['v2', 'x', 'cards', '.'][any(4)]; for (let k = any(9); k >= 0; k--) a += parts[any(parts.length)]; rows.push([a, read(a)]) }
writeFileSync(process.argv[2] + '/addresses.json', JSON.stringify(rows))
