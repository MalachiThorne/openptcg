import { hash, randomBytes } from 'node:crypto'
import { mkdir, readFile } from 'node:fs/promises'
import { monitorEventLoopDelay } from 'node:perf_hooks'
import { writeWhole } from './collect.ts'

/** Upper ends of the groups that response times are counted in, in milliseconds. */
const STEPS = [2, 5, 10, 25, 50, 100, 250, 500, 1000, 2500, 5000]
const MAX_VISITORS = 200_000
const MAX_TEXTS = 2000
/** So many different visitors must have made a search before its text is kept. */
const ENOUGH = 3

type Counts = Record<string, number>
/** `times` has one number per step, and a last one for everything slower. */
export type Totals = { requests: Record<string, Counts>; times: Record<string, number[]>; milliseconds: Counts; stoppedSearches: number }
export type Day = Totals & { date: string; visitors: number; nothingFound: Counts }
export type Visit = { path: string; status: number; ms: number; client: string; search?: string | null; stopped?: boolean }
export type Pull = { shop: string; ok: boolean; seconds: number }

/** `people` are the first few scrambled addresses that made this search. It is empty again once there were enough. */
type Search = { count: number; people?: Set<string> }

/** A few fixed names, because every new name would be stored for good and anybody can make up addresses. */
export function routeOf(path: string): string {
  const parts = path.split('/').filter(Boolean)
  const japanese = parts[0] === 'ja'
  const [version, resource, id, extra, more] = japanese ? parts.slice(1) : parts
  if (more !== undefined || (extra !== undefined && !(resource === 'cards' && extra === 'prices' && version === 'v2'))) return 'other'
  const name = version === 'health' ? 'health' : version === 'v1' ? 'v1' : version === 'prices' ? 'price link'
    : version !== 'v2' ? 'other' : extra ? 'price history'
    : resource === 'cards' ? (id === undefined ? 'card search' : 'card') : resource === 'sets' ? (id === undefined ? 'set search' : 'set')
    : resource && ['types', 'subtypes', 'supertypes', 'rarities'].includes(resource) ? 'lists' : 'other'
  return !japanese || name === 'other' ? name : version === 'v2' ? `${name} (ja)` : 'other'
}

const nothing = (): Totals => ({ requests: {}, times: {}, milliseconds: {}, stoppedSearches: 0 })
function add(totals: Totals, route: string, { status, ms, stopped }: Visit): void {
  const statuses = (totals.requests[route] ??= {})
  statuses[status] = (statuses[status] ?? 0) + 1
  const step = STEPS.findIndex((end) => ms <= end)
  const times = (totals.times[route] ??= Array<number>(STEPS.length + 1).fill(0))
  times[step === -1 ? STEPS.length : step]!++
  totals.milliseconds[route] = (totals.milliseconds[route] ?? 0) + ms
  if (stopped) totals.stoppedSearches++
}

/** The time that this share of the requests stayed under, such as 0.95. An estimate, because only the groups are known. */
export function percentile(times: readonly number[], share: number): number | null {
  const all = times.reduce((sum, count) => sum + count, 0)
  if (all === 0) return null
  let before = 0
  for (const [i, count] of times.entries()) {
    if (count > 0 && before + count >= share * all) {
      const from = STEPS[i - 1] ?? 0, to = STEPS[i] ?? from
      return Math.round((from + (to - from) * ((share * all - before) / count)) * 10) / 10
    }
    before += count
  }
  return STEPS.at(-1)!
}

export type Metrics = ReturnType<typeof createMetrics>
/** Counts what happens. Visitors' addresses are never kept: only a scrambled form, in memory, with a secret that is thrown away every day. */
export function createMetrics(version: string, now: () => Date = () => new Date()) {
  /** Asked for every request, so the text is made once a day. */
  let date = '', dayNumber = -1
  const today = () => {
    const time = now(), number = Math.floor(time.getTime() / 86_400_000)
    if (number !== dayNumber) { dayNumber = number; date = time.toISOString().slice(0, 10) }
    return date
  }
  const total = nothing()
  const pulls: Record<string, { ok: number; failed: number; seconds: number; lastOk?: number }> = {}
  const freshDay = (): Day => ({ date: today(), ...nothing(), visitors: 0, nothingFound: {} })
  let day = freshDay(), visitors = new Set<string>(), secret = randomBytes(32).toString('base64'), texts = new Map<string, Search>()
  const finished: Day[] = []
  const snapshot = (): Day => ({
    ...day, visitors: Math.max(day.visitors, visitors.size),
    // A search that only one or two people made, however often, could say something about them.
    nothingFound: Object.fromEntries([...texts].filter(([, search]) => !search.people).map(([text, { count }]): [string, number] => [text, count]).sort((a, b) => b[1] - a[1])),
  })
  const turnDay = () => {
    if (day.date === today()) return
    finished.push(snapshot())
    day = freshDay(); visitors = new Set(); secret = randomBytes(32).toString('base64'); texts = new Map()
  }
  const lag = monitorEventLoopDelay({ resolution: 20 })
  lag.enable()
  return {
    visit(visit: Visit): void {
      turnDay()
      const route = routeOf(visit.path)
      add(total, route, visit)
      if (route === 'health') return
      add(day, route, visit)
      const text = visit.search?.trim().slice(0, 200)
      if (!text && visitors.size >= MAX_VISITORS) return
      const person = hash('sha256', secret + visit.client, 'base64url').slice(0, 12)
      if (visitors.size < MAX_VISITORS) visitors.add(person)
      if (!text || (!texts.has(text) && texts.size >= MAX_TEXTS)) return
      const search = texts.get(text) ?? { count: 0, people: new Set() }
      search.count++
      search.people?.add(person)
      if (search.people && search.people.size >= ENOUGH) delete search.people
      texts.set(text, search)
    },
    pull({ shop, ok, seconds }: Pull): void {
      const entry = (pulls[shop] ??= { ok: 0, failed: 0, seconds: 0 })
      entry[ok ? 'ok' : 'failed']++
      entry.seconds = seconds
      if (ok) entry.lastOk = now().getTime() / 1000
    },
    /** Continues a day that was saved before a restart. */
    resume(saved: Day): void {
      if (saved.date !== day.date) return
      const { requests, times, milliseconds, stoppedSearches } = saved
      day = { ...day, requests, times, milliseconds, stoppedSearches, visitors: saved.visitors }
      texts = new Map(Object.entries(saved.nothingFound).map(([text, count]) => [text, { count }]))
    },
    today(): Day { turnDay(); return snapshot() },
    /** Days that ended since this was last asked. */
    takeFinished: (): Day[] => finished.splice(0),
    /** Everything in the format that Prometheus and Grafana read. */
    text(prices: Record<string, { updatedAt?: string; count: number }> = {}): string {
      const lines: string[] = []
      const metric = (name: string, type: string, help: string, rows: [labels: Counts | Record<string, string>, value: number, suffix?: string][]) => {
        if (!rows.length) return
        lines.push(`# HELP ${name} ${help}`, `# TYPE ${name} ${type}`)
        for (const [labels, value, suffix = ''] of rows) {
          const list = Object.entries(labels).map(([key, text]) => `${key}="${String(text).replace(/["\\\n]/g, '_')}"`).join(',')
          lines.push(`${name}${suffix}${list && `{${list}}`} ${value}`)
        }
      }
      metric('openptcg_info', 'gauge', 'The version that runs.', [[{ version }, 1]])
      metric('openptcg_requests_total', 'counter', 'Answered requests.', Object.entries(total.requests).flatMap(([route, statuses]) => Object.entries(statuses).map(([status, count]): [Record<string, string>, number] => [{ route, status }, count])))
      metric('openptcg_request_seconds', 'histogram', 'Time the server took to answer.', Object.entries(total.times).flatMap(([route, times]) => {
        let sum = 0
        const rows = times.map((count, i): [Record<string, string>, number, string] => [{ route, le: i < STEPS.length ? String(STEPS[i]! / 1000) : '+Inf' }, (sum += count), '_bucket'])
        return [...rows, [{ route }, (total.milliseconds[route] ?? 0) / 1000, '_sum'], [{ route }, sum, '_count']]
      }))
      metric('openptcg_stopped_searches_total', 'counter', 'Searches refused because they took too long.', [[{}, total.stoppedSearches]])
      metric('openptcg_visitors_today', 'gauge', 'Different addresses since midnight UTC or the last restart.', [[{}, visitors.size]])
      metric('openptcg_price_pulls_total', 'counter', 'Price downloads.', Object.entries(pulls).flatMap(([shop, { ok, failed }]): [Record<string, string>, number][] => [[{ shop, result: 'ok' }, ok], [{ shop, result: 'failed' }, failed]]))
      metric('openptcg_price_pull_seconds', 'gauge', 'How long the last price download took, for both shops together.', Object.entries(pulls).map(([shop, { seconds }]) => [{ shop }, seconds]))
      metric('openptcg_price_pull_last_success_timestamp_seconds', 'gauge', 'When prices were last downloaded.', Object.entries(pulls).flatMap(([shop, { lastOk }]): [Record<string, string>, number][] => lastOk === undefined ? [] : [[{ shop }, lastOk]]))
      metric('openptcg_prices', 'gauge', 'Products with a price.', Object.entries(prices).map(([shop, { count }]) => [{ shop }, count]))
      metric('openptcg_prices_date_timestamp_seconds', 'gauge', 'The day the prices are from.', Object.entries(prices).flatMap(([shop, { updatedAt }]): [Record<string, string>, number][] => {
        const time = Date.parse(`${updatedAt?.replaceAll('/', '-')}T00:00:00Z`)
        return Number.isNaN(time) ? [] : [[{ shop }, time / 1000]]
      }))
      const { user, system } = process.cpuUsage()
      metric('process_cpu_seconds_total', 'counter', 'Processor time used.', [[{}, (user + system) / 1e6]])
      metric('process_resident_memory_bytes', 'gauge', 'Memory in use.', [[{}, process.memoryUsage.rss()]])
      metric('process_start_time_seconds', 'gauge', 'When the server started.', [[{}, performance.timeOrigin / 1000]])
      // While the one thread is busy, everybody waits. The timer itself takes 20 ms, which is not a delay.
      metric('openptcg_waiting_p99_seconds', 'gauge', 'How long requests had to wait for the thread since the last reading.', [[{}, Math.max(0, lag.percentile(99) / 1e9 - 0.02)]])
      lag.reset()
      return lines.join('\n') + '\n'
    },
  }
}

/** Keeps one small file per day, because monitoring services forget after a while. */
export function keepDays(metrics: Metrics, folder: URL) {
  const file = (date: string) => new URL(`${date}.json`, folder)
  const write = (day: Day) => writeWhole(file(day.date), JSON.stringify({
    ...day, speed: Object.fromEntries(Object.entries(day.times).map(([route, times]) => [route, { p50: percentile(times, 0.5), p95: percentile(times, 0.95), p99: percentile(times, 0.99) }])),
  }, null, 1))
  let last: Promise<void> = Promise.resolve()
  return {
    async load(): Promise<void> {
      await mkdir(folder, { recursive: true })
      try {
        metrics.resume(JSON.parse(await readFile(file(metrics.today().date), 'utf8')))
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') console.error("Today's numbers could not be read, starting at zero:", error)
      }
    },
    /** One at a time, so that an older state never replaces a newer one. */
    save(): Promise<void> {
      last = last.then(async () => {
        const today = metrics.today()
        for (const day of [...metrics.takeFinished(), today]) await write(day)
      }).catch((error) => console.error("The day's numbers were not saved:", error))
      return last
    },
  }
}
