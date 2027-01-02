# Agent guide

Only correcting a card? That needs neither Go nor TypeScript, only a file in `corrections/`: see [Fix a card](CONTRIBUTING.md#fix-a-card-in-your-browser).

openptcg is a drop-in replacement for the Pokémon TCG API. Apps switch by changing one address, so never change an ID, a field name or a response shape of `/v2` or `/v1`.

## Use pstack

Build, fix and review here with [pstack](https://github.com/cursor/plugins/tree/main/pstack). Read `skills/poteto-mode/SKILL.md` first (in Claude Code, `docs/harness/claude-code.md` before it), then follow the playbook that fits. If it is not installed, look for a copy in `~/.agents/pstack`.

This project differs from pstack in three ways:

- **No runtime dependencies** in TypeScript. In Go, only the three approved libraries (chi, golang.org/x/text and modernc.org/sqlite) and the eight they bring, and no other. Check outside data with small functions, not a schema library.
- **Comments stay** when they say why something is so, or help people who don't write code. `CONTRIBUTING.md` invites them.
- **People decide** what is published. Ask the maintainer before a release, or a message to anybody else.

## Before you open a pull request

```bash
npm run check    # everything GitHub checks that is possible here
```

- Read [`docs/testing.md`](docs/testing.md): what each kind of test is for, and which ones a new address must bring.
- Meet [`docs/standards.md`](docs/standards.md). If you changed how requests are answered, run `npm run load` too.
- Describe a new address or field in `docs/openapi.yaml` first, with an example. Then write the failing test, then the code.
- `npm run contract` fails when a change would break an app. Change something else, and only if that is impossible give the reason in `docs/breaking-changes.txt`.
- After a larger change to the tests, run `npm run faults`: it puts mistakes into the code and says which ones no test notices.
- Fix a card in `corrections/`. Never edit `imported/` or `mapping/` by hand.
- Follow the rules of the sites the data comes from. tcgcsv.com allows one request at a time, 100 ms apart, and one archive every 5 seconds.
- Use plain words. Readers include people who have never programmed.

## Go

`npm run check -- go` runs `gofmt`, `go vet`, `staticcheck` and the tests. GitHub also runs the tests with `-race`, on Linux. That needs a C compiler, so it is not part of the check on your computer.

- **Errors.** Return them, with what was being done: `fmt.Errorf("reading %s: %w", name, err)`. Never drop one with `_`. Callers ask with `errors.Is` and `errors.As`, never by comparing text. `panic` only when our own code is wrong.
- **Contexts.** `ctx` is the first parameter of everything that waits. It is never kept in a struct. An answer that several visitors wait for does not use one visitor's context.
- **Goroutines.** Whoever starts one knows when it ends, and waits for it. `docs/go/shapes.md` lists those that live as long as the program.
- **No state in package variables.** Only things that never change, such as a table or an error value. What a function needs is given to it: settings, clock, log, folder.
- **Shared data does not change.** Make a new snapshot and swap the pointer. Use a lock only for counters, and keep it inside one type.
- **Types.** Two numbers or texts that must not be mixed up get two types. Check data from outside where it comes in, once.
- **Interfaces** are small and belong to the package that uses them. Return real types. Never put a nil pointer into an interface.
- **Time in tests.** Use `testing/synctest` or a clock that is passed in. Never a real pause.
- **No new library** without the maintainer. The list is `docs/go/libraries.txt`.
- **The server knows nothing of the card tools.** `cmd/openptcg` never uses a package below `internal/cardtools`. Until [#131](https://github.com/MalachiThorne/openptcg/issues/131) brings a check for it, look yourself.
- **Files of others are data.** They are read and never run, in any language.
