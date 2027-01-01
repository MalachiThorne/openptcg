import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createAnswers, type Answer } from '../src/answers.ts'

const answer = (size: number) => ({ status: 200, body: Buffer.alloc(size), headers: {}, path: '', search: null })

test('answers are kept until the room is used up, and the least used go first', () => {
  const answers = createAnswers(100_000)
  for (let i = 0; i < 20; i++) answers.keep(`/${i}`, answer(3000), answers.version())
  answers.get('/0')
  for (let i = 20; i < 30; i++) answers.keep(`/${i}`, answer(3000), answers.version())
  assert.ok(answers.get('/0'), 'asked for a moment ago')
  assert.equal(answers.get('/1'), undefined)
  assert.ok(answers.get('/29'))
  assert.ok(answers.bytes() <= 100_000)
})

test('a huge answer, and any answer without room, is not kept', () => {
  const answers = createAnswers(100_000)
  answers.keep('/huge', answer(50_000), answers.version())
  assert.equal(answers.get('/huge'), undefined)
  const none = createAnswers(0)
  none.keep('/a', answer(1), none.version())
  assert.equal(none.get('/a'), undefined)
})

test('an answer begun before the prices changed is not kept after it', () => {
  const answers = createAnswers(100_000), begun = answers.version()
  answers.keep('/early', answer(10), begun)
  answers.clear()
  answers.keep('/late', answer(10), begun)
  assert.equal(answers.get('/early'), undefined)
  assert.equal(answers.get('/late'), undefined)
  assert.equal(answers.bytes(), 0)
})

test('people who ask for the same thing at once share one answer', async () => {
  const answers = createAnswers(100_000)
  const made: ((made: Answer) => void)[] = []
  const make = () => new Promise<Answer>((resolve) => { made.push(resolve) })
  const first = answers.getOrMake('a', make), second = answers.getOrMake('a', make), other = answers.getOrMake('b', make)
  assert.equal(made.length, 2)

  answers.clear()
  const afterNewPrices = answers.getOrMake('a', make)
  assert.equal(made.length, 3, 'an answer with the old prices is not given to somebody who asks after the change')
  made[0]!(answer(10)); made[1]!(answer(20)); made[2]!(answer(30))
  assert.deepEqual((await Promise.all([first, second, other, afterNewPrices])).map(({ body }) => body.length), [10, 10, 20, 30])
  assert.equal(answers.get('a')?.body.length, 30)
  assert.equal(answers.get('b'), undefined)
})

test('past prices are never kept, however their address is written', async () => {
  const answers = createAnswers(100_000)
  for (const path of ['/v2/cards/a-1/prices', '/v2/cards/a-1/%70rices', '/v2/cards/a-1/prices/']) {
    await answers.getOrMake(path, async () => ({ ...answer(10), path }))
    assert.equal(answers.get(path), undefined, path)
  }
})

test('an answer that fails is tried again by the next person', async () => {
  const answers = createAnswers(100_000)
  await assert.rejects(answers.getOrMake('a', async () => { throw new Error('broken') }), /broken/)
  assert.equal((await answers.getOrMake('a', async () => answer(10))).body.length, 10)
  await answers.getOrMake('missing', async () => ({ ...answer(10), status: 404 }))
  assert.equal(answers.get('missing'), undefined)
})
