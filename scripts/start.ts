/** Starts the server, downloading the card data first if it is not there yet or belongs to another version. The published Docker image comes without it. */
import { ensureData } from './fetch-data.ts'

await ensureData()
await import('../src/server.ts')
