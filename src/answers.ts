/** Finished answers, ready to be sent again. They stay until the prices change or newer ones need the room. */

/** `path` and `search` are for counting: the address without the search, and the search when it found nothing. */
export type Answer = { status: number; body: Buffer; headers: Readonly<Record<string, string>>; path: string; search: string | null }
/** No single answer may push out a large part of the others. */
const LARGEST = 1 / 16
/** Roughly what an entry takes besides its body: the address, the headers and the map itself. */
const OVERHEAD = 1000

/** Lists and cards stay the same until the prices change. The past prices of a card also change at midnight. */
export const canKeep = (method: string | undefined, address: string) => (method === 'GET' || method === 'HEAD') && /^\/(?:ja\/)?v[12]\//.test(address) && !/\/prices\/*(?:\?|$)/.test(address)

export function createAnswers(maxBytes: number) {
  /** Least recently used first, because a Map keeps the order in which entries were added. */
  const kept = new Map<string, Answer>()
  const sizeOf = (key: string, answer: Answer) => answer.body.length + key.length * 2 + OVERHEAD
  let bytes = 0
  let version = 0
  return {
    get(key: string): Answer | undefined {
      const answer = kept.get(key)
      if (answer) { kept.delete(key); kept.set(key, answer) }
      return answer
    },
    /** Changes with the prices. An answer that was begun before is out of date once it is finished, so it is not kept. */
    version: () => version,
    keep(key: string, answer: Answer, begun: number): void {
      const size = sizeOf(key, answer)
      if (begun !== version || size > maxBytes * LARGEST || kept.has(key)) return
      // gzip hands out a small part of a large buffer, and keeping the part would keep all of it.
      const body = Buffer.allocUnsafeSlow(answer.body.length)
      answer.body.copy(body)
      kept.set(key, { ...answer, body })
      bytes += size
      for (const [oldest, old] of kept) {
        if (bytes <= maxBytes) break
        kept.delete(oldest)
        bytes -= sizeOf(oldest, old)
      }
    },
    clear(): void { kept.clear(); bytes = 0; version++ },
    bytes: () => bytes,
  }
}
