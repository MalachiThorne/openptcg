/**
 * Puts the dashboard and the alerts into Grafana. Running it again updates them.
 * Usage: node deploy/monitoring/apply.ts
 * Needs: GRAFANA_URL, GRAFANA_TOKEN (a service account token with the role Admin) and ALERT_EMAIL.
 */
const need = (name: string): string => { const value = process.env[name]?.trim(); if (!value) throw new Error(`${name} is not set`); return value }
const address = need('GRAFANA_URL').replace(/\/$/, ''), token = need('GRAFANA_TOKEN'), email = need('ALERT_EMAIL')
const DAY = 86_400, FOLDER = 'openptcg-folder'

async function call(method: string, path: string, body?: object): Promise<any> {
  const response = await fetch(address + path, {
    method, signal: AbortSignal.timeout(30_000), body: body && JSON.stringify(body),
    // Without the last header, Grafana locks what it receives, and nobody could adjust an alert by hand.
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', 'X-Disable-Provenance': 'true' },
  })
  const text = await response.text()
  if (!response.ok) throw new Error(`${method} ${path}: ${response.status} ${text}`)
  return text ? JSON.parse(text) : undefined
}

const sources: any[] = await call('GET', '/api/datasources')
const wanted = sources.filter((source) => source.type === 'prometheus')
// Grafana Cloud also has one about its own bill. The main one ends in "-prom".
const source = process.env.GRAFANA_SOURCE ? wanted.find((one) => one.uid === process.env.GRAFANA_SOURCE) : wanted.find((one) => one.uid === 'grafanacloud-prom') ?? wanted.find((one) => one.name.endsWith('-prom')) ?? wanted[0]
if (!source) throw new Error('Grafana has no Prometheus data source')
const datasource = { type: 'prometheus', uid: source.uid }

// ---------- What is shown

/** People's requests. The check of /health every minute would hide problems. */
const PEOPLE = 'route!="health"'
const speed = (share: number, by = '') => `histogram_quantile(${share}, sum by (le${by && `, ${by}`}) (rate(openptcg_request_seconds_bucket{${PEOPLE}}[5m])))`
const memory = '1 - node_memory_MemAvailable_bytes / node_memory_MemTotal_bytes'
const processor = '1 - avg(rate(node_cpu_seconds_total{mode="idle"}[5m]))'
const disk = '1 - node_filesystem_avail_bytes{mountpoint="/"} / node_filesystem_size_bytes{mountpoint="/"}'
const failed = `sum(rate(openptcg_requests_total{${PEOPLE},status=~"5.."}[5m]))`
const age = 'time() - openptcg_prices_date_timestamp_seconds'

type Query = [expr: string, legend?: string]
type Panel = { title: string; unit?: string; width?: number; kind?: 'stat' | 'timeseries' | 'bargauge'; queries: Query[]; note?: string; lines?: [value: number, color: string][]; max?: number; decimals?: number }
const ROWS: [title: string, panels: Panel[]][] = [
  ['Now', [
    { title: 'API', kind: 'stat', width: 4, queries: [['up{job="openptcg"}']], lines: [[1, 'green']], note: '1 means it is running' },
    { title: 'Running version', kind: 'stat', width: 4, queries: [['openptcg_info', '{{version}}']] },
    { title: 'Requests in 24 hours', kind: 'stat', width: 4, decimals: 0, queries: [[`sum(increase(openptcg_requests_total{${PEOPLE}}[24h]))`]] },
    { title: 'Visitors today', kind: 'stat', width: 4, queries: [['openptcg_visitors_today']], note: 'Since midnight UTC or the last restart' },
    { title: 'p95', kind: 'stat', width: 4, unit: 's', queries: [[speed(0.95)]], lines: [[0, 'green'], [0.5, 'red']] },
    { title: 'Age of the prices', kind: 'stat', width: 4, unit: 's', queries: [[age, '{{shop}}']], lines: [[0, 'green'], [4 * DAY, 'red']] },
  ]],
  ['Speed', [
    { title: 'How long answers take', unit: 's', width: 12, queries: [[speed(0.5), 'p50'], [speed(0.95), 'p95'], [speed(0.99), 'p99']], lines: [[0.5, 'red']] },
    { title: 'p95 of each kind of request', unit: 's', width: 12, queries: [[speed(0.95, 'route'), '{{route}}']] },
    { title: 'Waiting for the server (p99)', unit: 's', width: 12, queries: [['openptcg_waiting_p99_seconds', 'wait']], note: 'While one search runs, everybody else waits' },
    { title: 'Searches stopped because they took too long', width: 12, queries: [['increase(openptcg_stopped_searches_total[1h])', 'in the last hour']] },
  ]],
  ['Use', [
    { title: 'Requests per second', unit: 'reqps', width: 12, queries: [[`sum by (route) (rate(openptcg_requests_total{${PEOPLE}}[5m]))`, '{{route}}']] },
    { title: 'Answers by status', unit: 'reqps', width: 12, queries: [[`sum by (status) (rate(openptcg_requests_total{${PEOPLE}}[5m]))`, '{{status}}']], note: '429 means a visitor reached the limit' },
  ]],
  ['Pulling data', [
    { title: 'Age of the prices', unit: 's', width: 8, queries: [[age, '{{shop}}']], lines: [[4 * DAY, 'red']] },
    { title: 'Products with a price', width: 8, queries: [['openptcg_prices', '{{shop}}']] },
    { title: 'Time since the last download', unit: 's', width: 8, queries: [['time() - openptcg_price_pull_last_success_timestamp_seconds', '{{shop}}']], lines: [[2 * DAY, 'red']] },
  ]],
  ['Server', [
    { title: 'Memory', unit: 'percentunit', width: 8, max: 1, queries: [[memory, 'server'], ['process_resident_memory_bytes{job="openptcg"} / on(instance) node_memory_MemTotal_bytes', 'API']], lines: [[0.2, 'orange'], [0.9, 'red']], note: 'Oracle may take back a free server that stays under 20% in memory, processor and network for a week' },
    { title: 'Processor', unit: 'percentunit', width: 8, max: 1, queries: [[processor, 'in use']] },
    { title: 'Disk', unit: 'percentunit', width: 8, max: 1, queries: [[disk, 'in use']], lines: [[0.8, 'red']] },
    { title: 'Network', unit: 'Bps', width: 24, queries: [['sum(rate(node_network_transmit_bytes_total[5m]))', 'sent'], ['sum(rate(node_network_receive_bytes_total[5m]))', 'received']] },
  ]],
]

let id = 0, y = 0
const panels: object[] = []
for (const [title, row] of ROWS) {
  panels.push({ id: ++id, type: 'row', title, collapsed: false, panels: [], gridPos: { x: 0, y: y++, w: 24, h: 1 } })
  let x = 0
  const height = row[0]!.kind === 'stat' ? 4 : 8
  for (const { title: name, kind = 'timeseries', width = 8, unit = 'short', queries, note, lines, max, decimals } of row) {
    if (x + width > 24) { x = 0; y += height }
    panels.push({
      id: ++id, type: kind, title: name, description: note, datasource, gridPos: { x, y, w: width, h: height },
      targets: queries.map(([expr, legendFormat = ''], i) => ({ refId: String.fromCharCode(65 + i), expr, legendFormat, datasource, instant: kind === 'stat', range: kind !== 'stat' })),
      fieldConfig: { overrides: [], defaults: {
        unit, min: 0, max, decimals,
        ...(kind === 'timeseries' ? { custom: { fillOpacity: 10, thresholdsStyle: { mode: lines ? 'dashed' : 'off' } } } : {}),
        thresholds: { mode: 'absolute', steps: [{ value: null, color: kind === 'stat' && lines?.[0]![1] === 'green' && lines[0]![0] > 0 ? 'red' : 'green' }, ...(lines ?? []).map(([value, color]) => ({ value, color }))] },
      } },
      options: kind === 'stat' ? { textMode: queries[0]![0] === 'openptcg_info' ? 'name' : queries[0]![1] ? 'value_and_name' : 'value', reduceOptions: { calcs: ['lastNotNull'] } } : { legend: { displayMode: 'list', placement: 'bottom' }, tooltip: { mode: 'multi' } },
    })
    x += width
  }
  y += height
}
const dashboard = {
  uid: 'openptcg', title: 'openptcg', timezone: 'browser', refresh: '1m', time: { from: 'now-24h', to: 'now' }, panels, schemaVersion: 39,
  annotations: { list: [{ name: 'Releases', enable: true, iconColor: 'blue', datasource, expr: 'changes(process_start_time_seconds{job="openptcg"}[2m]) > 0', step: '60s', titleFormat: 'Started again' }] },
}

// ---------- What is reported

type Alert = { uid: string; title: string; expr: string; above?: number; below?: number; for: string; text: string; silent?: 'Alerting' | 'OK' }
const ALERTS: Alert[] = [
  { uid: 'openptcg-down', title: 'The API is down', expr: 'up{job="openptcg"}', below: 1, for: '2m', silent: 'Alerting', text: 'The API, or the whole server, has not answered for 2 minutes.' },
  { uid: 'openptcg-errors', title: 'Requests fail', expr: `${failed} / sum(rate(openptcg_requests_total{${PEOPLE}}[5m]))`, above: 0.01, for: '5m', text: 'More than 1% of the requests end in a server error. The reason is in the log: sudo docker logs openptcg-api-1' },
  { uid: 'openptcg-slow', title: 'The API is slow', expr: speed(0.95), above: 0.5, for: '10m', text: 'For 10 minutes, one in 20 answers took longer than half a second.' },
  // The date of a price has no time of day, so 3 full days have passed once it is 4 days ago.
  { uid: 'openptcg-prices', title: 'Prices are old', expr: `max(${age})`, above: 4 * DAY, for: '1h', text: 'A shop has sent no new prices for more than 3 days.' },
  { uid: 'openptcg-disk', title: 'The disk is almost full', expr: `max(${disk})`, above: 0.8, for: '15m', text: 'More than 80% of the disk is in use.' },
  { uid: 'openptcg-memory', title: 'Memory is almost full', expr: memory, above: 0.9, for: '15m', text: 'More than 90% of the memory is in use.' },
  { uid: 'openptcg-idle', title: 'The server looks idle to Oracle', expr: `avg_over_time((${memory})[1d:10m])`, below: 0.22, for: '1h', text: 'Memory use is close to 20%. Under that for 7 days, with a quiet processor and network, Oracle may take the free server back.' },
]
const rules = ALERTS.map((alert) => ({
  uid: alert.uid, title: alert.title, condition: 'B', for: alert.for, orgID: 1, folderUID: FOLDER, ruleGroup: 'openptcg',
  // No numbers means the server is gone, which the first alert reports. One message is enough.
  noDataState: alert.silent ?? 'OK', execErrState: 'Error', annotations: { summary: alert.text, __dashboardUid__: 'openptcg', __panelId__: '2' }, labels: { service: 'openptcg' },
  data: [
    { refId: 'A', relativeTimeRange: { from: 600, to: 0 }, datasourceUid: source.uid, model: { refId: 'A', expr: alert.expr, instant: true, range: false } },
    { refId: 'B', relativeTimeRange: { from: 0, to: 0 }, datasourceUid: '__expr__', model: { refId: 'B', type: 'threshold', expression: 'A', conditions: [{ evaluator: alert.above === undefined ? { type: 'lt', params: [alert.below] } : { type: 'gt', params: [alert.above] } }] } },
  ],
}))

const folders: { uid: string }[] = await call('GET', '/api/folders?limit=1000')
if (!folders.some((folder) => folder.uid === FOLDER)) await call('POST', '/api/folders', { uid: FOLDER, title: 'openptcg' })
await call('POST', '/api/dashboards/db', { dashboard, folderUid: FOLDER, overwrite: true })

const CONTACT = { uid: 'openptcg-email', name: 'openptcg email', type: 'email', settings: { addresses: email, singleEmail: true } }
const contacts: { uid: string }[] = await call('GET', '/api/v1/provisioning/contact-points')
if (contacts.some((contact) => contact.uid === CONTACT.uid)) await call('PUT', `/api/v1/provisioning/contact-points/${CONTACT.uid}`, CONTACT)
else await call('POST', '/api/v1/provisioning/contact-points', CONTACT)
await call('PUT', `/api/v1/provisioning/folder/${FOLDER}/rule-groups/openptcg`, {
  title: 'openptcg', folderUid: FOLDER, interval: 60, rules: rules.map((rule) => ({ ...rule, notification_settings: { receiver: CONTACT.name, repeat_interval: '1d' } })),
})
console.log(`Ready: ${address}/d/openptcg with ${panels.length - ROWS.length} charts and ${rules.length} alerts.`)
