# framevise

framevise takes an idea to a crafted, published film, without slop.

It is not an AI video generator. It ships the process: research, a concept with a feeling, a stylesheet,
styleframes, one beat, script and voice, the film in 16:9, 9:16, 1:1 and 4:5, and packaging, with the director's
approval between stages. You bring the host (Claude Code or OpenCode) and the model.

> **Status: pre-alpha.** Nothing runs yet. This repository holds the skeleton the first proofs are built in.

## What is in v1

- **The `framevise` CLI.** It drives the process through a local engine that keeps one journal of every stage,
  gate and job, and never lets a gate pass silently.
- **The desktop app.** The director's room, for review and direction: frame-pinned notes, gates, plans and
  sheets. It is not an editor.
- **Host adapters** for Claude Code and OpenCode: the agents and skills a host needs, generated from one source.
- **Workers** the engine runs as separate programs: HyperFrames, ffmpeg, ComfyUI, Blender and a Python audio
  worker.

How the pieces fit: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Develop

Requires [Bun](https://bun.sh) 1.5 or later, Node 24 or later, [uv](https://docs.astral.sh/uv/) and `ffmpeg`
on the PATH.

```sh
bun install
bun run gate   # typecheck, lint, dependency rules, every test
```

The gate stops at the first step that fails, and its last lines name everything that did not run and why, one
tab-separated line each:

```text
did-not-run	test	<runner>	<file>	<test>	<reason>
did-not-run	step	<step>	-	-	<reason>
gate: passed; did not run: 3 tests, 0 steps
```

A focused test (`only`) fails the gate, and so does a node test file that calls `process.exit(0)`. SIGINT or
SIGTERM to the gate stops what it is running and ends with the same lines, with `FAILED`.

What the gate fetches, each at its locked version and once per machine (later runs use the cache):

- **On macOS, the Electron binary** (about 115 MB), by Electron's own installer, which checks its checksum. The
  desktop app's built tests run a copy of it, with no window and no Dock icon; they also need `ffmpeg`.
- **On Apple silicon, the audio worker's speaking group** (see [workers/audio](workers/audio/README.md)).

What this adds to a run, measured on an Apple silicon Mac that was busy with other work: the desktop app's
built tests 2 to 3 minutes; the speaking group and its tests 25 to 65 s; the Electron step 2 to 6 s on a new
checkout (unpacking) and 0.1 s after. The first download of each comes on top.

Offline, once a first run has filled the caches, run it as `UV_OFFLINE=1 bun run gate`: without it uv asks for
one of the audio worker's packages by URL and the step fails.

It never downloads a model. The two tests that load one run when the engine home already holds both (set
`FV_AUDIO_MODELS` to use another folder) and memory pressure is at level 1. The capture tests need the headless
browser, which `bun run --cwd workers/capture browser` fetches.

A clean Linux machine needs Bun, Node, uv and `ffmpeg`, and network access for the first install. uv fetches the
Python the audio worker pins when the machine has none. For the capture tests, also fetch the headless browser
and install the system libraries it needs. The desktop app tests and the speaking group are for macOS, so the
gate lists them as not run there.

See [CONTRIBUTING.md](CONTRIBUTING.md).

## Licence

Apache-2.0 ([LICENSE](LICENSE)), except [`workers/blender`](workers/blender), which is GPL-3.0-or-later because
it drives Blender's Python API and runs as a separate program.
