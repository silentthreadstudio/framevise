# Contributing

framevise is a 0.1 beta. Expect large changes, and open an issue before you build something big.

## Set up

You need:

- git and [Bun](https://bun.sh) 1.5 or later;
- [Node](https://nodejs.org) 24 or later, on which many tests run a second time;
- [uv](https://docs.astral.sh/uv/) and `ffmpeg` on the PATH.

```sh
bun install
bun run gate   # typecheck, lint, dependency rules, every test
```

The gate must pass before a change is merged. To use framevise from your checkout, see
[Run from source](docs/install.md#run-from-source).

## The gate

It stops at the first step that fails, and its last lines name everything that did not run and why, one tab-separated
line each:

```text
did-not-run	test	<runner>	<file>	<test>	<reason>
did-not-run	step	<step>	-	-	<reason>
gate: passed; did not run: 3 tests, 0 steps
```

A focused test (`only`) fails the gate, and so does a node test file that calls `process.exit(0)`. SIGINT or SIGTERM to
the gate stops what it is running and ends with the same lines, with `FAILED`.

What it fetches, each at its locked version and once per machine:

- **On macOS, the Electron binary** (about 115 MB), by Electron's own installer, which checks its checksum. The desktop
  app's built tests run a copy of it, with no window and no Dock icon.
- **On Apple silicon, the audio worker's speaking group** (see [workers/audio](workers/audio/README.md)).

It never downloads a model. The two tests that load one run when the engine home already holds both (set
`FV_AUDIO_MODELS` to use another folder) and memory pressure is at level 1. The capture tests need a headless browser of
their own, which `bun run --cwd workers/capture browser` fetches.

Offline, once a first run has filled the caches, run it as `UV_OFFLINE=1 bun run gate`: without it uv asks for one of the
audio worker's packages by URL and the step fails.

The desktop app's tests and the speaking group are for macOS. Elsewhere the gate lists them as not run.

## On GitHub

Every pull request runs the [`ci` workflow](.github/workflows/ci.yml): the quick checks on Linux, then the tests on a Mac
with an Apple chip. It leaves out the audio worker's speaking group, which only the gate on your own Mac runs. It also runs
`bun scripts/check-private.ts`, which refuses keys, private notes, films, sounds and paths into a home folder.

A version is released by its tag, `v0.1.0`: the [`release` workflow](.github/workflows/release.yml) builds the app, attests
where it comes from and makes a draft with the changelog's notes. A maintainer tries the draft, then publishes it.

## Rules

- **Commits** follow [Conventional Commits](https://www.conventionalcommits.org): `type(scope): summary`,
  imperative, lowercase, no trailing period, 72 characters or fewer. One logical change per commit.
- **Changelog.** A change somebody notices when using framevise gets a line in [CHANGELOG.md](CHANGELOG.md), in words
  for that person.
- **Boundaries.** Respect the dependency rules, listed at the top of
  [scripts/check-deps.ts](scripts/check-deps.ts). The gate enforces them.
- **Tests.** Every change proves its behaviour with a test; every bug fix adds a regression test.
  Run Bun's tests with `bun run test`, not a bare `bun test`: the script gives each test 60 s, where Bun's
  own default is 5 s and no setting file of Bun 1.5.0 raises it past the first test file. A test that needs
  longer states its own limit.
- **Determinism.** Anything that draws frames is a pure function of time.
- **Dependencies.** Read the licence before adding one, and pin its version. GPL tools (FFmpeg, Blender,
  ComfyUI) are run as separate programs, never linked.
- **No generated media or model weights** in the repository.

## Licence of contributions

Contributions are licensed under Apache-2.0.
