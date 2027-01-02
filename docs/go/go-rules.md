# Go rules for this project

pstack has a skill for TypeScript (`typescript-best-practices`) and none for Go. I looked through every file of the copy used here. So the project brings its own, as few as possible. [Issue 01](https://github.com/malachithorne/openptcg/issues/91) puts the text below into `AGENTS.md`, together with the checks that enforce it.

Everything that a tool can check is a check and not a rule to remember (pstack: encode lessons in structure).

## The text for AGENTS.md

> ## Go
>
> `npm run check -- go` runs `gofmt`, `go vet`, `staticcheck` and the tests. GitHub also runs the tests with `-race`, on Linux. That needs a C compiler, so it is not part of the check on your computer.
>
> - **Errors.** Return them, with what was being done: `fmt.Errorf("reading %s: %w", name, err)`. Never drop one with `_`. Callers ask with `errors.Is` and `errors.As`, never by comparing text. `panic` only when our own code is wrong.
> - **Contexts.** `ctx` is the first parameter of everything that waits. It is never kept in a struct. An answer that several visitors wait for does not use one visitor's context.
> - **Goroutines.** Whoever starts one knows when it ends, and waits for it. `docs/go/shapes.md` lists those that live as long as the program.
> - **No state in package variables.** Only things that never change, such as a table or an error value. What a function needs is given to it: settings, clock, log, folder.
> - **Shared data does not change.** Make a new snapshot and swap the pointer. Use a lock only for counters, and keep it inside one type.
> - **Types.** Two numbers or texts that must not be mixed up get two types. Check data from outside where it comes in, once.
> - **Interfaces** are small and belong to the package that uses them. Return real types. Never put a nil pointer into an interface.
> - **Time in tests.** Use `testing/synctest` or a clock that is passed in. Never a real pause.
> - **No new library** without the maintainer. The list is `docs/go/libraries.txt`.
> - **The server knows nothing of the card tools.** `cmd/openptcg` never uses a package below `internal/cardtools`. Until [#131](https://github.com/MalachiThorne/openptcg/issues/131) brings a check for it, look yourself.
> - **Files of others are data.** They are read and never run, in any language.

## Where each rule comes from

| Rule | Source | Words of the source |
|---|---|---|
| Errors are not dropped | [Go Code Review Comments](https://go.dev/wiki/CodeReviewComments#handle-errors) | "Do not discard errors using `_` variables." |
| Wrapping, `Is`, `As` | [Go blog, errors in Go 1.13](https://go.dev/blog/go1.13-errors) | "Wrap an error to expose it to callers. Do not wrap an error when doing so would expose implementation details." |
| No panic | [Go Code Review Comments](https://go.dev/wiki/CodeReviewComments#dont-panic) | "Don't use panic for normal error handling." |
| Contexts | [Package context](https://pkg.go.dev/context#pkg-overview) | "Do not store Contexts inside a struct type; instead, pass a Context explicitly to each function that needs it." |
| Goroutines | [Go Code Review Comments](https://go.dev/wiki/CodeReviewComments#goroutine-lifetimes) | "When you spawn goroutines, make it clear when - or whether - they exit." |
| No package state | [Google's Go style, global state](https://google.github.io/styleguide/go/best-practices#global-state) | "Libraries should not force their clients to use APIs that rely on global state." |
| Interfaces | [Go Code Review Comments](https://go.dev/wiki/CodeReviewComments#interfaces) | "Go interfaces generally belong in the package that uses values of the interface type" |
| Race check only on GitHub | [Data Race Detector](https://go.dev/doc/articles/race_detector#Requirements) | "The race detector requires cgo to be enabled, and on non-Darwin systems requires an installed C compiler." |
| A race test has to run the code | [the same page](https://go.dev/doc/articles/race_detector#How_To_Use) | "The race detector only finds races that happen at runtime, so it can't find races in code paths that are not executed." |
| `go vet` | [cmd/vet](https://pkg.go.dev/cmd/vet) | "Vet examines Go source code and reports suspicious constructs" |

The rules on shared data, types, time, card tools and files of others are ours. They follow from [shapes.md](shapes.md) and from pstack's type-system-discipline and separate-before-serializing-shared-state.

## The checker beside go vet

| | |
|---|---|
| **Chosen** | [staticcheck](https://staticcheck.dev/docs/) 2026.2.2 (v0.8.2, October 12, 2026), MIT licence. Its notes say that it supports Go 1.27. I ran it with Go 1.27.5 on the trial programs: it works |
| How it runs | `go run honnef.co/go/tools/cmd/staticcheck@v0.8.2 ./...`, so it is **not** in `go.mod`. A `tool` line there would make its libraries look like ours and trip the check of the fixed list |
| Not chosen | [golangci-lint](https://github.com/golangci/golangci-lint/releases) v2.16.0. It bundles many checkers, each to be switched on, off and explained. We need one |
| Would change it | staticcheck lags behind a new Go version |

**Tried here:** `go test -race` on Windows without a C compiler stops with "-race requires cgo". The first draft of this plan asked for it in every issue, also in those for newcomers.
