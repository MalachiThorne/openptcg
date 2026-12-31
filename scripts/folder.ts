import { mkdir, readdir, rm, writeFile } from 'node:fs/promises'

/** Set IDs come from other projects and become file names, so one such as "../src/app" must not get out of its folder. */
const SAFE = /^[A-Za-z0-9][\w.+-]*\.json$/

/** Makes these the only JSON files in the folder. Nothing is written when a name is not safe. */
export async function replaceFiles(folder: URL, files: Map<string, string>): Promise<void> {
  const names = new Set<string>()
  for (const name of files.keys()) {
    if (!SAFE.test(name)) throw new Error(`"${name}" is not a safe file name`)
    // Windows and macOS see "SM4a.json" and "SM4A.json" as one file.
    if (names.has(name.toLowerCase())) throw new Error(`Two sets would be saved as "${name}"`)
    names.add(name.toLowerCase())
  }
  await mkdir(folder, { recursive: true })
  for (const [name, text] of files) await writeFile(new URL(name, folder), text)
  for (const name of await readdir(folder)) if (name.endsWith('.json') && !files.has(name)) await rm(new URL(name, folder))
}
