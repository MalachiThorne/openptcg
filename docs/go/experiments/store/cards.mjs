// Writes every finished card of both languages, one JSON line each, with today's code. Usage: node cards.mjs <folder of the api> <out file>
import { writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
const [api, out] = process.argv.slice(2), from = (f) => import(pathToFileURL(api + '/src/' + f))
const { loadStore, loadJapanese } = await from('load.ts'), { applyPrices } = await from('prices.ts'), { savedPrices } = await from('collect.ts')
const en = await loadStore('original'), ja = await loadJapanese()
applyPrices(en, await savedPrices(), 'https://api.example.org')
const lines = [...en.cardsByNumber, ...ja.cardsByNumber].map((c) => JSON.stringify(c))
writeFileSync(out, lines.join('\n') + '\n')
console.log(en.cards.length, 'English and', ja.cards.length, 'Japanese cards,', Math.round(lines.join('').length / 2 ** 20), 'million characters')
