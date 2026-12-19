# framevise

framevise takes an idea to a crafted, published film, without slop.

It is not an AI video generator. It ships the process: research, a concept with a feeling, a stylesheet,
styleframes, one beat, script and voice, the film in 16:9, 9:16 and 1:1, and packaging, with the director's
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

Requires [Bun](https://bun.sh) 1.5 or later. Node 24 or later is supported too.

```sh
bun install
bun run gate   # typecheck, lint, dependency rules, tests
```

See [CONTRIBUTING.md](CONTRIBUTING.md).

## Licence

Apache-2.0 ([LICENSE](LICENSE)), except [`workers/blender`](workers/blender), which is GPL-3.0-or-later because
it drives Blender's Python API and runs as a separate program.
