# Agent guide

openptcg is a drop-in replacement for the Pokémon TCG API. Apps switch by changing one address, so never change an ID, a field name or a response shape of `/v2` or `/v1`.

## Use pstack

Build, fix and review here with [pstack](https://github.com/cursor/plugins/tree/main/pstack). Read `skills/poteto-mode/SKILL.md` first (in Claude Code, `docs/harness/claude-code.md` before it), then follow the playbook that fits. If it is not installed, look for a copy in `~/.agents/pstack`.

This project differs from pstack in three ways:

- **No runtime dependencies.** Check outside data with small functions, not a schema library.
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
