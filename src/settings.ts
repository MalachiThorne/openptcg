import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

/** A mistyped limit must stop the server from starting, because a limit that is silently off protects nobody. */
export function numberSetting(name: string, fallback: number, env: NodeJS.ProcessEnv = process.env): number {
  const text = env[name]?.trim()
  if (!text) return fallback
  if (!/^\d+$/.test(text)) throw new Error(`${name} must be a whole number, not "${text}"`)
  return Number(text)
}

/** One of a few words, such as "on" or "off", in upper or lower case. */
export function choiceSetting<T extends string>(name: string, allowed: readonly T[], fallback: NoInfer<T>, env: NodeJS.ProcessEnv = process.env): T {
  const text = env[name]?.trim()
  if (!text) return fallback
  const choice = allowed.find((word) => word === text.toLowerCase())
  if (choice === undefined) throw new Error(`${name} must be ${allowed.map((word) => `"${word}"`).join(' or ')}, not "${text}"`)
  return choice
}

/** A secret that is long enough not to be guessed. */
export function secretSetting(name: string, env: NodeJS.ProcessEnv = process.env): string | undefined {
  const text = env[name]?.trim()
  if (!text) return undefined
  // The value itself stays out of the message, because logs are read by more people than settings.
  if (text.length < 32) throw new Error(`${name} must have at least 32 characters`)
  return text
}

/** A web address without the slash at the end. */
export function addressSetting(name: string, fallback: string, env: NodeJS.ProcessEnv = process.env): string {
  const text = env[name]?.trim()
  if (!text) return fallback
  if (!/^https?:\/\//i.test(text) || !URL.canParse(text)) throw new Error(`${name} must be a full web address, such as https://api.example.com, not "${text}"`)
  return text.replace(/\/+$/, '')
}

export const root = new URL('../', import.meta.url)
/** The downloaded cards belong to this version of the code, so they are kept apart from the prices, which outlive an upgrade. */
export const cardFile = new URL('data/base.json', root)
export const pricesDir = process.env.PRICES_DIR ? pathToFileURL(resolve(process.env.PRICES_DIR) + '/') : new URL('data/', root)
