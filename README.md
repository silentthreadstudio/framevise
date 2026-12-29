# framevise

framevise is being built to take an idea to a crafted, published film, without slop.

It is not an AI video generator. It ships the process: research, a concept with a feeling as a storyboard, an
animatic, style frames, a motion test and then the whole film, in 9:16, 16:9, 1:1 or 4:5, with the director's
approval along the way. You bring the host (Claude Code or OpenCode) and the model.

> **Status: pre-alpha.** It runs from a source checkout and changes often. No new film has yet gone from an
> idea to a finished film.

- **How far it has been taken:** in a test, a new film from a clean install has passed the research approval,
  which was then the first.
- **In place:** the `framevise` command and its engine, the approvals, the setup for Claude Code and OpenCode,
  rendering with HyperFrames, the checks and the sound mix.
- **Voice:** a local voice, Kokoro, speaks the lines, or you bring a recording.
- **Not proven:** the example film in `skills/fv-films` went through every step up to the finished film, but
  its makers worked on framevise. No normal session has done that yet.
- **Not ready:** nothing packages or publishes a film.
- **Not published:** no package and no app download; the command and the app run from your checkout.
- **Tested on:** a Mac with Apple silicon. Other machines are untested.

## What you need

- git, to get the source.
- [Bun](https://bun.sh) 1.5 or later, which runs framevise.
- [Node](https://nodejs.org) 24 or later, which runs HyperFrames, the renderer. The first render fetches
  HyperFrames from npm.
- [uv](https://docs.astral.sh/uv/), which runs the audio worker that mixes the sound. On a Mac with
  [Homebrew](https://brew.sh): `brew install uv`.
- `ffmpeg`, which reads and writes picture and sound. On a Mac with Homebrew: `brew install ffmpeg`.
- [Claude Code](https://claude.com/claude-code) or [OpenCode](https://opencode.ai) 2.6.4 or later, which does
  the work with the model you choose. Sign in to it before you start.

`framevise tools`, once you have started below, says which of the tools films use are on your computer and how
to get the others ([security.md](docs/security.md#installing-tools)).

## Start

From the source to the first approval. The repository is private for now, so cloning it needs access.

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

- `bun link` puts `framevise` in Bun's global bin folder as a link to your checkout, so keep the checkout. It
  ends by suggesting `bun link @framevise/cli`: ignore that, the command is already linked.
- The `export` line lasts for that terminal. To have `framevise` in new terminals too, add it to your shell's
  profile, which framevise never edits itself. With zsh, the Mac's default, run this once:

  ```sh
  bun pm bin -g >/dev/null && echo "export PATH=\"$(bun pm bin -g):\$PATH\"" >> ~/.zshrc
  ```

- Start `claude` or `opencode` in a terminal where `framevise --help` works, or it cannot run framevise.
- `framevise install` writes the agents and skills into the folder you are in. Claude Code asks whether you
  trust the folder; until you do, it asks before each `framevise` call.

Then tell the host your idea, in your own words. It makes a folder for the film with `framevise new`, does the
research, talks the idea over with you and draws it as a storyboard, the first approval. It gives you a link:
open it in a browser, watch the storyboard, and approve it or ask for changes. Nothing moves on until you do.
The approvals come in this order: storyboard, animatic, style frames, motion test, film. A film started before
this order keeps its own.

`framevise status --film <film folder>` shows where a film stands, `framevise --help` lists the commands and
`framevise --version` says which version you have. Most answers are JSON, which your agent reads.

## Desktop app

A window for reviewing your films. It is optional: every approval also opens in a browser. On a Mac with Apple
silicon, start it from your checkout:

```sh
cd /path/to/framevise/packages/desktop
bun run start
```

The first run downloads Electron, about 115 MB. The window lists your films, shows what waits for your
approval, plays videos frame by frame, takes your notes and records your decision. If it says that framevise is
not running, press **Start framevise**; before your first film the list is then empty.

The command returns and the window stays open. Quitting the app leaves the engine, the part that keeps and
renders your films, running until you stop it (see [Remove](#remove)). To build an app you can open from
Finder, see [docs/install.md](docs/install.md).

Before you start a newer version of the app, quit any Framevise that is open. Your unsent notes are taken into
the app's own folder once; notes written after that in an older version are not carried over.

## Remove

```sh
export PATH="$(bun pm bin -g):$PATH"
cd ~/framevise-films
framevise uninstall
[ "$(readlink "$(bun pm bin -g)/fv")" = framevise ] && rm "$(bun pm bin -g)/fv"
cd /path/to/framevise/packages/cli
bun unlink
pid="$(plutil -extract pid raw "${FRAMEVISE_HOME:-$HOME/Library/Application Support/framevise}/engine.lock")"
[ -n "$pid" ] && ps -ww -p "$pid" -o command= | grep -qE '(engine/src/main\.ts|framevise-engine) serve$' && kill "$pid"
```

`uninstall` removes what `install` wrote and leaves your films. The `[` line removes the short name `fv`, if
`install` made it. If you added the `export` line to your shell's profile, take it out yourself.

For the desktop app, quit it. If you copied a built **Framevise** into Applications, move it to the Trash.
Then delete its own folder, `~/Library/Application Support/Framevise App`, which holds the notes you have not
sent. Builds under `packages/desktop/out` go with the checkout. An app you ran before it had that folder left
its browser files in the engine's folder, `~/Library/Application Support/framevise`, and they go with it.

The engine is a program that starts with your first film and keeps running until it is stopped: the last two
lines stop it. They read its number from `engine.lock` and stop that process only if it is a framevise engine.
A lock can be left behind by a crash, so a lock does not mean that an engine is running; with none to stop, the
lines stop nothing, and may print an error. What stays is your films, and the engine's folder,
`~/Library/Application Support/framevise` (or `FRAMEVISE_HOME`): its journal of every film's steps and
approvals, its list of films, its log and the film libraries you installed. Delete the folder yourself if you want none of it.

## What is in it

- **The `framevise` CLI.** It drives the process through a local engine that keeps one journal of every stage,
  gate and job, and never lets a gate pass silently.
- **The desktop app.** The director's room, for review and direction: it lists your films, shows what waits
  for approval, plays videos frame by frame, takes notes marked on a region of a still and records your
  decision. It is not an editor.
- **Host adapters** for Claude Code and OpenCode: the agents and skills a host needs, generated from one source.
- **Workers** the engine runs as separate programs: HyperFrames, ffmpeg and a Python audio worker. Workers for
  ComfyUI and Blender are planned, not built.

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

Apache-2.0 ([LICENSE](LICENSE)), except [`workers/blender`](workers/blender), the place of the planned Blender
worker, which is GPL-3.0-or-later because it is to drive Blender's Python API as a separate program.
