# framevise

framevise takes an idea to a crafted, published film, without slop.

It is not an AI video generator. It ships the process: research, a concept with a feeling, a stylesheet,
styleframes, one beat, script and voice, the film in 16:9, 9:16, 1:1 and 4:5, and packaging, with the director's
approval between stages. You bring the host (Claude Code or OpenCode) and the model.

> **Status: pre-alpha.** It runs from a source checkout and changes often.

- **Works:** the `framevise` command and its engine, the stages and approvals, the setup for Claude Code and
  OpenCode, rendering with HyperFrames, the checks and the sound mix.
- **Does not yet:** voice is not connected, so a film has no voice unless you bring a recording. No package is
  published, neither the command nor the desktop app.
- **Tested on:** a Mac with Apple silicon. Other machines are untested.

## What you need

- git, to get the source.
- [Bun](https://bun.sh) 1.5 or later, which runs framevise.
- [Node](https://nodejs.org) 24 or later, which runs HyperFrames, the renderer. The first render fetches
  HyperFrames from npm.
- [uv](https://docs.astral.sh/uv/), which runs the audio worker that mixes the sound.
- `ffmpeg`, which reads and writes picture and sound.
- [Claude Code](https://claude.com/claude-code) or [OpenCode](https://opencode.ai) 2.6.4 or later, which does
  the work with the model you choose.

## Start

From the source to the first approval:

```sh
git clone https://github.com/silentthreadstudio/framevise.git
cd framevise
bun install
cd packages/cli
bun link
export PATH="$(bun pm bin -g):$PATH"
mkdir -p ~/framevise-films
cd ~/framevise-films
framevise install --host claude
claude
```

For OpenCode, the last two lines are `framevise install --host opencode` and `opencode`.

- `bun link` puts `framevise` in Bun's global bin folder as a link to your checkout, so keep the checkout.
- The `export` line lasts for that terminal. To keep it, add it to your shell's profile yourself: framevise
  never edits one.
- `framevise install` writes the agents and skills into the folder you are in. Claude Code asks whether you
  trust the folder; until you do, it asks before each `framevise` call.

Then tell the host your idea, in your own words. It makes a folder for the film with `framevise new`, does the
research and opens the first approval. It gives you a link: open it in a browser, read the research, and
approve it or ask for changes. Nothing moves on until you do.

`framevise status --film <film folder>` shows where a film stands, and `framevise --help` lists the commands.

## Remove

```sh
cd ~/framevise-films
framevise uninstall
[ "$(readlink "$(bun pm bin -g)/fv")" = framevise ] && rm "$(bun pm bin -g)/fv"
cd /path/to/framevise/packages/cli
bun unlink
```

`uninstall` removes what `install` wrote and leaves your films. The third line removes the short name `fv`, if
`install` made it.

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
