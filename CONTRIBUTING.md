# Contributing

framevise is pre-alpha. The architecture is still being proven, so expect large changes.

## Set up

```sh
bun install
bun run gate
```

`bun run gate` runs the TypeScript build check, Biome, the dependency rules and the tests. It must pass before
a change is merged.

## Rules

- **Commits** follow [Conventional Commits](https://www.conventionalcommits.org): `type(scope): summary`,
  imperative, lowercase, no trailing period, 72 characters or fewer. One logical change per commit.
- **Boundaries.** Respect the dependency rules in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md). The gate
  enforces them.
- **Tests.** Every change proves its behaviour with a test; every bug fix adds a regression test.
  Run Bun's tests with `bun run test`, not a bare `bun test`: the script gives each test 60 s, where Bun's
  own default is 5 s and no setting file of Bun 1.5.0 raises it past the first test file. A test that needs
  longer states its own limit.
- **Determinism.** Anything that draws frames is a pure function of time.
- **Dependencies.** Read the licence before adding one, and pin its version. GPL tools (FFmpeg, Blender,
  ComfyUI) are run as separate programs, never linked.
- **No generated media or model weights** in the repository.

## Licence of contributions

Contributions are licensed under Apache-2.0, except changes inside `workers/blender`, which are licensed under
GPL-3.0-or-later.
