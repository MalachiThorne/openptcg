/** The fixed list of Go libraries. The check itself needs Go, this needs none. */
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { hiddenCode, libraryProblems, type GoMod } from '../scripts/go.ts'

const approved = await readFile(new URL('../docs/go/libraries.txt', import.meta.url), 'utf8')
const mod = (libraries: Record<string, string>): GoMod => ({ Require: Object.entries(libraries).map(([Path, Version]) => ({ Path, Version })) })
/** All that are approved. */
const all = {
  'github.com/go-chi/chi/v5': 'v5.5.0', 'golang.org/x/text': 'v0.45.0', 'modernc.org/sqlite': 'v1.64.0',
  'github.com/dustin/go-humanize': 'v1.1.0', 'github.com/google/uuid': 'v1.6.0', 'github.com/mattn/go-isatty': 'v0.0.24', 'github.com/ncruces/go-strftime': 'v1.1.0', 'github.com/remyoudompheng/bigfft': 'v0.0.0-20230129092748-24d4a6f8daec',
  'golang.org/x/sys': 'v0.49.0', 'modernc.org/libc': 'v1.80.1', 'modernc.org/mathutil': 'v1.7.1', 'modernc.org/memory': 'v1.12.1',
}
const sqlite = mod({ 'modernc.org/libc': 'v1.80.1' })

test('the approved Go libraries pass, and so does none at all', () => {
  assert.deepEqual(libraryProblems(mod(all), approved, sqlite), [])
  assert.deepEqual(libraryProblems({}, approved, undefined), [])
})

test('any other Go library is named', () => {
  const problems = libraryProblems(mod({ ...all, 'github.com/google/go-cmp': 'v0.7.0' }), approved, sqlite)
  assert.equal(problems.length, 1)
  assert.match(problems[0]!, /github\.com\/google\/go-cmp.*libraries\.txt/)
})

test('a Go library cannot come in under the name of another', () => {
  const [problem] = libraryProblems({ ...mod(all), Replace: [{ Old: { Path: 'golang.org/x/text' }, New: { Path: 'example.com/text' } }] }, approved, sqlite)
  assert.match(problem!, /example\.com\/text in the place of golang\.org\/x\/text/)
})

test('modernc.org/libc has to be the version that modernc.org/sqlite names', () => {
  const [problem] = libraryProblems(mod({ ...all, 'modernc.org/libc': 'v1.81.0' }), approved, sqlite)
  assert.match(problem!, /has modernc\.org\/libc v1\.81\.0.*exactly v1\.80\.1/)
})

test('nothing gets into the Go program without standing in go.mod', () => {
  const texts: Record<string, string> = {
    'cmd/a/list.go': 'package main\n\nimport (\n\t"fmt"\n\t"C"\n)\n', 'cmd/a/alone.go': 'package main\n\n// int one;\nimport "C"\n', 'cmd/a/brackets.go': 'package main\n\nimport ("C")\n', 'cmd/a/odd.go': 'package main\n\nimport (\n\t/* hidden */ `C` // here\n)\n',
    'cmd/a/fine.go': 'package main\n\nimport "fmt"\n\nvar letters = []string{\n\t"C",\n}\n\nconst c = "C"\n',
  }
  const problems = (...files: string[]) => hiddenCode(files, (file) => texts[file] ?? '')
  assert.deepEqual(problems('go.mod', 'docs/go/experiments/go.mod', 'docs/go/experiments/tcgdex/go.mod', 'cmd/a/fine.go', 'docs/vendors.md', 'test/go.test.ts'), [])
  for (const file of ['go.work', 'cmd/go.work', 'cmd/other/go.mod', 'docs/go/go.mod', ...Object.keys(texts).filter((name) => !name.endsWith('fine.go'))]) assert.match(problems(file).join(), new RegExp(`^${file.replaceAll('.', '\\.')} `), file)
  assert.match(problems('vendor/modules.txt', 'vendor/example.com/x/x.go').join('\n'), /^vendor\/ has copies of libraries.*$/)
})
