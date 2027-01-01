// Loaded into the server with --import: lets a test stop it politely on any system, ask what it uses, and give it a disk that does not work.
import fs from 'node:fs'
import { syncBuiltinESMExports } from 'node:module'

process.on('message', (wanted) => {
  if (wanted === 'stop') process.emit('SIGTERM')
  if (wanted === 'usage') {
    globalThis.gc()
    const { heapUsed, external } = process.memoryUsage()
    const open = process.getActiveResourcesInfo().filter((name) => !/Timeout|Immediate/.test(name)).length
    process.send({ memory: heapUsed + external, open })
  }
})
process.channel?.unref()

/** DISK=full, read-only, or killed: then the server dies in the middle of writing a file. */
const disk = process.env.DISK
const failed = (code) => Object.assign(new Error(`${code}: the test's disk does not work`), { code })
const { writeFile, mkdir, rename } = fs.promises
if (disk === 'full') fs.promises.writeFile = async (file, content) => { await writeFile(file, content.slice(0, 20)); throw failed('ENOSPC') }
if (disk === 'killed') fs.promises.writeFile = async (file, content) => { await writeFile(file, content.slice(0, content.length / 2)); process.kill(process.pid, 'SIGKILL') }
if (disk === 'read-only') {
  fs.promises.writeFile = async () => { throw failed('EROFS') }
  fs.promises.rename = async () => { throw failed('EROFS') }
  fs.promises.mkdir = async (folder, options) => { if (fs.existsSync(folder)) return mkdir(folder, options); throw failed('EROFS') }
}
if (disk) syncBuiltinESMExports()
