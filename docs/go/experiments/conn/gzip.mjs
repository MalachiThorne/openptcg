import { gzipSync } from 'node:zlib'; import { readFileSync } from 'node:fs'
const page = readFileSync(process.argv[2] + '/cards.jsonl').subarray(0, 800000)
for (const size of [3000, 100000, 800000]) { let out; const t = performance.now(); for (let i = 0; i < 20; i++) out = gzipSync(page.subarray(0, size)); console.log('gzip', size, 'bytes: node', out.length, 'in', ((performance.now() - t) / 20).toFixed(2), 'ms') }
