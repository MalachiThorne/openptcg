import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createAnswers } from '../src/answers.ts'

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
