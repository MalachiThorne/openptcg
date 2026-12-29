import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

/** A mistyped limit must stop the server from starting, because a limit that is silently off protects nobody. */
export function numberSetting(name: string, fallback: number, env: NodeJS.ProcessEnv = process.env): number {
  const text = env[name]?.trim()
  if (!text) return fallback
  if (!/^\d+$/.test(text)) throw new Error(`${name} must be a whole number, not "${text}"`)
  return Number(text)
}

export const root = new URL('../', import.meta.url)
/** The downloaded cards belong to this version of the code, so they are kept apart from the prices, which outlive an upgrade. */
export const cardFile = new URL('data/base.json', root)
export const pricesDir = process.env.PRICES_DIR ? pathToFileURL(resolve(process.env.PRICES_DIR) + '/') : new URL('data/', root)
