/** What every list that can be searched does: cards and sets, in English and Japanese. Each suite calls this once for its own address. */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { get, inFront, json } from './client.ts'

const BROKEN = ['name:(', 'name:', 'name:"x', '(name:x', 'name:x)', 'name:x OR', 'id:[1 TO', 'id:[1]', 'id:[1 2]', 'pikachu', '-', ':', '!', 'releaseDate:[yesterday TO *]', '('.repeat(2000), '-'.repeat(2000) + 'name:x']
/** Nothing in these means anything, and none of them may do harm. */
const ODD = ['name:\u0000', 'name:🔥', 'name:"\u202Eabc"', 'name:%', 'name:%2e%2e%2f', "name:\"' OR 1=1 --\"", 'name:"<script>"', '__proto__:x', 'constructor.name:x', 'name:' + '*a'.repeat(100), 'name:' + 'é'.repeat(1000), 'nosuchfield:x']
const NOT_A_PAGE = ['0', '-1', '1.5', 'x', '1e3', '+1', '٣', 'null', '9'.repeat(400)]

/** `known` is in the list, and `word` finds more than one item by name. */
export function behavesAsList(path: string, { known, word, skip = false }: { known: string; word: string; skip?: string | false }): void {
  const ask = (query: Record<string, string>) => json(`${path}?${new URLSearchParams(query)}`)
  const status = async (query: Record<string, string>) => (await get(`${path}?${new URLSearchParams(query)}`)).status
  const ids = ({ data }: { data: { id: string }[] }) => data.map(({ id }) => id)

  test(`${path}: pages join up without gaps or repeats`, { skip }, async () => {
    const whole = await ask({ orderBy: 'name,id' })
    assert.ok(whole.totalCount >= 60)
    const pages = await Promise.all([1, 2, 3].map((page) => ask({ orderBy: 'name,id', pageSize: '20', page: String(page) })))
    assert.deepEqual(pages.flatMap(ids), ids(whole).slice(0, 60))
    for (const [i, page] of pages.entries()) assert.deepEqual([page.page, page.pageSize, page.count, page.totalCount], [i + 1, 20, 20, whole.totalCount])
    const last = Math.ceil(whole.totalCount / 20), end = await ask({ pageSize: '20', page: String(last) })
    assert.equal(end.count, whole.totalCount - (last - 1) * 20, 'the last page has the rest')
  })

  test(`${path}: a page after the last is empty, and at most 250 come at once`, { skip }, async () => {
    const { totalCount } = await ask({ pageSize: '1' })
    for (const page of ['99999', String(Number.MAX_SAFE_INTEGER)]) assert.deepEqual(await ask({ page }), { data: [], page: Number(page), pageSize: 250, count: 0, totalCount })
    for (const pageSize of ['251', '99999', '9'.repeat(400)]) {
      const answer = await ask({ pageSize })
      assert.deepEqual([answer.pageSize, answer.count], [250, Math.min(250, totalCount)], pageSize.slice(0, 10))
    }
    assert.deepEqual(await ask({ page: '', pageSize: '', q: '', orderBy: '', select: '' }), await json(path), 'empty is the same as left out')
  })

  test(`${path}: a page that makes no sense is a 400`, { skip }, async () => {
    for (const text of NOT_A_PAGE) {
      assert.equal(await status({ page: text }), 400, `page=${text.slice(0, 10)}`)
      if (text.length < 10) assert.equal(await status({ pageSize: text }), 400, `pageSize=${text}`)
    }
  })

  test(`${path}: a broken search is a 400, and an odd one finds nothing or is a 400`, { skip }, async () => {
    for (const q of BROKEN) assert.equal(await status({ q }), 400, q.slice(0, 40))
    for (const q of ODD) {
      const answer = await get(`${path}?${new URLSearchParams({ q })}`)
      if (answer.status !== 400) assert.equal((await answer.json() as any).totalCount, 0, q.slice(0, 40))
    }
    assert.equal((await json('/health')).ok, true)
  })

  test(`${path}: a search that is too long says so`, { skip: skip || inFront && 'the web server in front may have a limit of its own' }, async () => {
    assert.equal(await status({ q: Array(2000).fill(`id:${known}`).join(' OR ') }), 431)
    assert.ok([200, 400].includes(await status({ q: Array(400).fill(`id:${known}`).join(' OR ') })))
  })

  test(`${path}: * finds everything, and a field that nothing has finds nothing`, { skip }, async () => {
    const all = await ask({ pageSize: '5' })
    for (const q of ['*', '*:*', ' * ', 'id:*']) assert.deepEqual(await ask({ q, pageSize: '5' }), all, q)
    assert.deepEqual(await ask({ q: 'nosuchfield:x' }), { data: [], page: 1, pageSize: 250, count: 0, totalCount: 0 })
  })

  test(`${path}: a search and its opposite share out the list`, { skip }, async () => {
    const [{ totalCount: all }, found, others] = await Promise.all([ask({ pageSize: '1' }), ask({ q: `name:${word}` }), ask({ q: `-name:${word}` })])
    assert.ok(found.totalCount > 1, `${word} finds ${found.totalCount}`)
    for (const item of found.data) assert.ok(item.name.toLowerCase().includes(word.toLowerCase()), item.name)
    assert.equal(found.totalCount + others.totalCount, all)
  })

  test(`${path}: sorting works in both directions, and by at most ten fields`, { skip }, async () => {
    const up = await ask({ orderBy: 'id', q: `name:${word}` }), down = await ask({ orderBy: '-id', q: `name:${word}` })
    assert.deepEqual(ids(up), ids(down).reverse())
    assert.notDeepEqual(ids(up), ids(down))
    assert.deepEqual(await ask({ orderBy: 'nosuchfield' }), await json(path), 'an unknown field changes nothing')
    const fields = (count: number) => Array.from({ length: count }, (_, i) => `field${i}`).join()
    assert.deepEqual([await status({ orderBy: fields(10), pageSize: '1' }), await status({ orderBy: fields(11), pageSize: '1' })], [200, 400])
  })

  test(`${path}: only the chosen fields come back`, { skip }, async () => {
    const chosen = async (select: string) => (await ask({ q: `!id:"${known}"`, select })).data
    const [whole] = (await ask({ q: `!id:"${known}"` })).data
    assert.deepEqual(await chosen('name'), [{ name: whole.name }])
    assert.deepEqual(await chosen(' id , images.small,images.logo,nosuchfield'), [{ id: known, images: Object.fromEntries(Object.entries(whole.images).filter(([name]) => name === 'small' || name === 'logo')) }])
    assert.deepEqual(await chosen('nosuchfield'), [{}])
    assert.deepEqual((await json(`${path}/${known}?select=name`)).data, { name: whole.name })
  })

  test(`${path}: one is the same alone as in the list`, { skip }, async () => {
    assert.deepEqual((await json(`${path}/${known}`)).data, (await ask({ q: `!id:"${known}"` })).data[0])
  })

  test(`${path}: an unknown ID is a 404, however odd`, { skip }, async () => {
    for (const id of ['none', `${known}x`, known.toUpperCase() === known ? known.toLowerCase() : known.toUpperCase(), '__proto__', 'constructor', '..%2f..%2fpackage.json', '%00', encodeURIComponent('🔥'), 'x'.repeat(3000)]) assert.equal((await get(`${path}/${id}`)).status, 404, id.slice(0, 40))
    // Caddy and Cloudflare refuse an address with a broken % themselves.
    for (const id of ['%FF', ...(inFront ? [] : ['%', '%E0%A4%A'])]) assert.equal((await get(`${path}/${id}`)).status, 400, id)
    assert.equal((await get(`${path}/${known}/more`, { undescribed: 'address' })).status, 404)
  })

  test(`${path}: a parameter that does not exist is ignored`, { skip }, async () => {
    for (const [wanted, asked] of [[`${path}?pageSize=3`, `${path}?pageSize=3&colour=red`], [`${path}/${known}`, `${path}/${known}?colour=red`]] as const) {
      assert.deepEqual(await (await get(asked, { undescribed: 'parameter' })).json(), await json(wanted))
    }
  })
}
