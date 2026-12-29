# Security

## Why the desktop app is unsigned

framevise is pre-alpha. The macOS app, Framevise, has no Apple Developer ID signature yet and Apple has not
notarised it. Both need a paid Apple Developer Program membership, which will be taken up once people use
the app.

What that means for you:

- **macOS blocks the first open.** Gatekeeper can't tell who built the app, so it asks you to allow it once
  ([install.md](install.md#first-open)).
- **The app has an ad-hoc signature only.** It shows that the bundle hasn't changed since it was built. It
  doesn't say who built it. Apple silicon Macs refuse to run code with no signature at all.
- **Homebrew's official repository has no cask for it**, because Homebrew disables casks that fail
  Gatekeeper's checks. A local cask still works ([install.md](install.md#from-a-local-homebrew-cask)).
- **Updates are not installed automatically.** Automatic updates need a signed app.

Since no signature tells you who built the app, check your download against its published SHA-256, or build
the app from source.

## Verify a download

Every DMG and zip comes with a SHA-256 checksum. In Terminal:

```sh
shasum -a 256 ~/Downloads/Framevise-<version>-arm64.dmg
```

The 64 characters it prints must match the published checksum exactly. If one character differs, the file is
not the one that was built: delete it.

After installing, you can also check that the bundle is intact. A bundle that was changed after it was built
fails this check:

```sh
codesign --verify --deep --strict /Applications/Framevise.app
```

It prints nothing when the bundle is intact.

## What the app may access

The app is one window that shows your films and takes your decisions. The engine, a separate program on your
Mac, keeps and renders them. The app:

- **talks to the engine only**, on `127.0.0.1`, with the session token the engine wrote in its home. It makes
  no other network requests;
- **registers the `framevise://` link scheme.** It opens gate links (`framevise://gate/<id>`) and ignores any
  other link;
- **can start the engine**, when none is running and you press **Start framevise**. It starts it as the
  `framevise` command does: never a second one, detached, in the engine home, and without your provider keys in
  its environment. It runs the program `FRAMEVISE_ENGINE` names, else an engine inside the app, else, in a
  source checkout, the engine's source on Bun. The engine it starts also looks for programs in
  `/opt/homebrew/bin` and `/usr/local/bin`. If an engine is there and does not answer, the app starts nothing
  and stops nothing;
- **may post notifications** about a gate waiting for you. macOS asks your permission first;
- **may show a badge in the menu bar.** This is off by default;
- **reads the path of a file you drop on its window.** It reads only the path, not the file;
- **writes to the clipboard** when you press **Copy command**;
- **keeps its settings and caches** in `~/Library/Application Support/Framevise`;
- **relaunches itself once at start-up** with `--force-color-profile=srgb`, so review frames are drawn in
  sRGB.

The window's page runs sandboxed, with context isolation on and no Node.js access. It reaches the app only
through a narrow bridge: the path of a dropped file, the gate links, the engine's address and token, the two
menu choices **All Films** and **Next Waiting**, which of the two the menu offers, and a request to start the engine. That request carries
nothing: the page cannot say what is run. The app answers the token and the start, and changes the menu, only
for the window's own page.

## Installing tools

framevise ships no ffmpeg, voice, library, Blender, uv or Node. It lists them, says which are on your computer
(`framevise tools`), and gives for each the command to copy and its makers' address. For some it can also run
that command, only when you ask:

- **in the app,** by pressing Install, which shows what will run. The engine takes this from the app's window
  alone: the request names a tool and no command, and one that does not come from the app is refused;
- **in a terminal,** with `framevise tools install <id>`, which refuses without an interactive terminal, shows
  the exact command and asks once.

The commands are a fixed list in the source (`packages/spec/src/tools/list.ts`), run without a shell, one at a
time, and can be stopped. The film libraries go into `libraries` in the engine's folder, at the versions the
list pins and without running their install scripts, and each new film gets its own copy of them. This stops an agent or a page from installing by haste, not by malice: a program that
already runs as you can read the engine's token, make its own terminal, or run `brew` itself.

## Films and provider keys

**A film's code runs as you.** When the engine renders or checks a film, the film's own code runs under your
user account and can read any file you can read, `secrets.env` included. Only open films you trust.

Provider keys, such as `ELEVENLABS_API_KEY`, go in `secrets.env` in the engine home
(`~/Library/Application Support/framevise`, or `FRAMEVISE_HOME` when set). It holds `NAME=value` lines, and a
line that starts with `export `, as in a shell profile, is read too. ElevenLabs needs both of these:

```sh
ELEVENLABS_API_KEY=your-key
ELEVENLABS_VOICE_ID=your-voice-id
```

The file must be readable by you only:

```sh
chmod 600 ~/Library/Application\ Support/framevise/secrets.env
```

Put nothing after a value: no comment, `;`, `,`, `\` or stray quote or backtick. Such a value is refused.

**The `framevise` command takes nothing from four files of the folder you run it in:** `.env` (and
`.env.local` and the like), `bunfig.toml`, `tsconfig.json` and `jsconfig.json`, there or in a parent folder.
Any of them could otherwise let a film folder run its own code or move framevise's settings. Run from source,
the command's first line turns them off; compiled, the flags it is built with do. Node reads none of them. So
what is in your environment is yours: a `.env` that names a setting changes nothing, and framevise says
nothing about it.

To set `FRAMEVISE_HOME`, `FRAMEVISE_ENGINE` or `CLAUDE_CONFIG_DIR`, export it in your shell. Give
`FRAMEVISE_ENGINE` an absolute path: a relative one, such as `./framevise-engine`, means a file in whatever
folder you run framevise in.

That promise is about those four files. From source, Bun itself still reads `package.json`, in that folder
and in its parents, before framevise starts. If something in one is wrong, Bun may print part of it. That
text comes from the folder, not from framevise, and may hold control codes that your terminal obeys. It runs
no code and changes no setting, and framevise cannot stop it.

**`install`, `install --check`, `update` and `uninstall` do read the project's `.fv/` folder.**
`profile.json` holds the saved answers, such as the model and whether the Stop hook is on. `install.json`
records what was installed, and `uninstall` removes what it records. A project you were given brings its
`.fv/` with it. Read it before you run one of these in a folder you don't trust.

**Run it as `framevise`, not through Bun.** `bun run` and `bun <path to main.ts>` skip that first line, so
the folder's `bunfig.toml` or `tsconfig.json` can run code before framevise's own, and nothing in framevise
can stop it.

**Where Bun may have loaded a `.env`, framevise drops what it names.** This is about two folders: the one you
run `bun <path to main.ts>` in (or with an `--env-file` handed to Bun, in `BUN_OPTIONS` say), and the one
you start an engine in by hand. Bun loads the `.env` files there (`.env`,
`.env.local`, `.env.development` and the like) by itself, so framevise drops every variable whose name
appears anywhere in them, `PATH` and `HOME` aside: provider keys and voice ids, but also proxies and the
rest. A mention counts, in a comment or a value too, and so does a variable you exported yourself.

- It says what it dropped, and for which file: in the terminal, or in `engine.log` in the engine home when a
  program started the engine for you. It names only settings it knows, such as the provider keys, the proxy,
  TLS and Node settings, `LANG` and `TMPDIR`, and counts the rest, since a word in the file may be a secret.
  No value is printed.
- A file that mentions `FRAMEVISE_HOME` while it is set stops framevise from starting, and so does a file
  that cannot be read. The message names the file.
- A named pipe, or anything else that is not a file or a link to one, is left alone: Bun loads nothing from
  it.

An engine that framevise starts for you runs in the engine home, not in your film's folder.

If a Bun program of your own uses framevise's client, only an engine it starts is protected. An engine that
already answers in the folder a `.env` names is used as it is, and your program keeps what Bun loaded.

This covers how framevise starts, not a film's own code. `framevise install` also runs `claude --version` or
`opencode --version` in the folder you call it from; what those programs read there is up to them.

**A key exported in your shell is not passed on.** macOS lets any program you run read the start-up
environment of your other programs (`ps eww`). So when framevise starts the engine for you, it leaves the
provider keys out of the engine's environment, and the engine does not see one you only exported.

This does not hide a key you export:

- your shell, and any command you run from it, `framevise` included, still has it in its environment;
- an engine that was already running keeps the environment it was started with. Restart it.

Leaving a key out of the environment does not protect it from a film you don't trust: that film can read
`secrets.env`.

## What a film may spend

No command makes a paid voice yet. These are the rules of the engine's ElevenLabs runner and its job queue,
which every paid job passes through.

**No cap, no paid request.** A film spends a provider's credits only when its `film.json` caps that provider,
with the most the film may spend in all:

```json
"budget": { "credits": { "elevenlabs": 500 } }
```

Nothing is sent, and the refusal says why, when:

- the film has no cap for the provider, or a cap of 0;
- the cap is written with other capitals, spaces or punctuation, such as `ElevenLabs` or `eleven_labs`, even
  beside the right one;
- `film.json` is missing, cannot be read, is not whole, is a link that leads out of the film, or holds a cap
  that is not a number of zero or more.

A typo or a look-alike letter, such as `elevnlabs`, is no cap: without the right one nothing is sent, and the
refusal names what it found under `budget.credits`. Beside the right one it is ignored, and the right one
counts.

The cap is read from the file when the job is asked for and again right before the paid request, so a cap you
lower while a job waits is seen. Local work, such as a render or a mix, needs no cap.

**What is counted.** The engine writes down its estimate before the request is sent, and counts the estimate
until the provider reports what it took. A request that was sent and got no clear answer keeps its estimate in
the count: it may already be charged. Your provider's usage page is what says.

**What a cap does not do.** It stops accidents, not someone set on spending:

- It is a line in `film.json`. Any program that can write your files can change it, an agent included.
- It is per film, not per account. Ten films with a cap of 500 may spend 5,000 between them. What a film has
  spent is counted under its `id`, in framevise's home on this computer, so a film given a new `id` starts a
  new count.
- Up to two takes already sent can pass it, by whatever the provider charges for them, and a provider may
  charge more than the estimate.
- It does not guard the key. A film's code, and any program you run, can read `secrets.env` and ask the
  provider directly.

The outer limit is your account with the provider: what your plan holds, and whatever limits the provider lets
you set on the account or on the key. framevise can neither see nor enforce those.

**Test runs.** So that a test cannot spend for real, the voice runner takes a process for a test run when
`NODE_ENV` is `test`, when `NODE_TEST_CONTEXT` is set (even to nothing), or when the file run is a test file.
It then reads no key from your own engine home, and takes no key that the process itself was started with. If
you have one of these set in your shell and are not running tests, the refusal names it: unset it.

## Reporting a vulnerability

Report it privately on GitHub: open the repository's **Security** tab and click **Report a vulnerability**.
Please don't open a public issue for it. Private reporting is switched on when the repository goes public.
