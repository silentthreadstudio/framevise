# Security

What framevise does on your Mac, whom it talks to, and what it does not protect you from.

- framevise has no account, sends no usage data and does not look for updates.
- Your films, notes and approvals stay on your Mac. The agents run in your own Claude Code or OpenCode, which sends
  what they read and write to the model provider you chose there.
- A film is code. Only open films you trust.

## Apple has not checked the app

Apple checks apps whose makers are in its paid developer programme. framevise is not in it yet. For you that means:

- **Your Mac stops the app once** if you downloaded it with a browser ([how to open it](install.md#why-your-mac-warns-you)).
  An app from the install command opens without that, and is checked by Apple no more than the other.
- **The app carries an ad-hoc signature.** It shows whether the app was changed after it was built, and not who built it.
  This prints nothing when the app is whole:

  ```sh
  codesign --verify --deep --strict /Applications/Framevise.app
  ```

- **Updates do not come by themselves.** You run the install command again.

Every release lists the SHA-256 sums of its files in `SHA256SUMS`. The install command compares the app with that list.
You can do [the same by hand](install.md#check-the-download). A sum shows that a file arrived whole. It does not show who
made it. If you want to rely on neither, [build the app yourself](install.md#run-from-source).

## What runs on your Mac

**The app** is a window that shows your films and takes your decisions. Its page runs in a sandbox and can reach only the
engine and a few fixed acts of the app, such as the ones [below](#what-the-app-does-in-the-first-steps). When it opens it
starts the engine. It answers links that begin with `framevise://gate/`, may show notifications if you allow it, and copies
a film to the place you choose when you export one.

To find your programs, the app starts your login shell and asks it for its PATH. It does so when it starts the engine, and
in the first steps and under **Tools** each time it looks again. Your shell runs your profile then, as in a new terminal
window. The app reads the PATH and nothing else of it.

**The engine** is a second program, the same one as the `framevise` command. It keeps the record of your films and makes
their pictures, clips and sound. It goes on after you close the app, until you shut down or restart the Mac.

The engine can be reached from your Mac only:

- The command talks to it over a socket file that only your user may open.
- The app talks to it on `127.0.0.1`, with a token. The engine makes a new one at each start and keeps it in a file that
  only your user may read. A web page you visit does not have it, and the engine refuses requests from other pages.

This keeps out web pages and the Mac's other users. It does not keep out a program that already runs as you, since that
can read the token as well.

### What the app does in the first steps

Each of these happens when you press its button, and not before:

- **Move it for me** moves the app from its disk image to Applications. An older Framevise there goes to the Trash. If your
  account may not write there, your Mac may ask for an administrator's password. framevise does not see it.
- **Add it for me** makes the link `~/.local/bin/framevise` to the program inside the app. It replaces a link that leads
  nowhere or to another copy of the app, and nothing else. If your terminal does not look in that folder, you get a line to
  paste, and the app does not touch your shell's settings.
- **Use this folder** makes the folder you see, `~/Framevise` unless you chose another, and runs `framevise install` in it.
  That asks Claude Code or OpenCode for its version and writes [what the agents need](#what-the-agents-may-do). It refuses
  your home folder and those above it, since the Director would then answer you in every folder below.
- **Get all** fetches four [tools](#the-tools) one after the other: Headless Chrome, ffmpeg, uv and the film tools.

The line that starts your agent and the sentence for a first film are for you to copy. The app starts no agent and writes
nothing into your terminal.

## What it reads and writes

| Place                                         | What is there                                                                                                                       |
| --------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| The folder you set up for films               | The agents and skills, their settings in `.claude/` or `.opencode/` and `opencode.jsonc`, and `.fv/`, which says what was installed |
| Each film's folder                            | The film: its pages, pictures, sound, clips and the finished files                                                                  |
| `~/Library/Application Support/framevise`     | The engine's own folder: its record, its log, the list of your films and folders, and the tools it fetched                          |
| `~/Library/Application Support/Framevise App` | The app's settings, where your films' folder is, and notes you have not sent                                                        |
| `~/.local/bin`                                | The link `framevise`, and sometimes the short name `fv`                                                                             |

The record holds each step that was shown, your decisions and your notes. In Claude Code it also holds what you write in a
conversation that leads a film, because a yes from the chat is compared with it.

framevise needs no password and edits no shell profile. The agents can read and write more than this: see
[below](#what-the-agents-may-do).

## When it goes to the internet

| When                                                                                          | To whom                                                                                                                                                                                                      |
| --------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| You run the install command                                                                   | GitHub                                                                                                                                                                                                       |
| You press **Get all**, or **Install for me** on a tool, or run `framevise tools install <id>` | Its makers, as the table below says                                                                                                                                                                          |
| In Explore the team puts a web page on the table without a picture of it                      | That page, to fetch the picture it names for itself. If it names one, also the first page of that site and wherever the picture lies. Without cookies or a sign-in, over https, and only to public addresses |
| You draw a film that uses HyperFrames, the renderer of earlier films                          | npm for HyperFrames, and Google Fonts for letters the film does not have. framevise switches its usage reports off                                                                                           |

The pages of a new film are drawn without the internet: the browser gets the files of the film, and every other address is
refused. The agents search the web and download songs, pictures and fonts with the means of Claude Code or OpenCode, under
the rules you set there.

### The tools

framevise ships none of these. It lists them, and fetches one only when you say so, in the app or at a terminal.

| Tool                      | From                                                                                         | How it is checked                                                               |
| ------------------------- | -------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| ffmpeg                    | Martin Riedl's build for Macs, `ffmpeg.martin-riedl.de`. ffmpeg.org has none for Apple chips | The SHA-256 he publishes                                                        |
| Headless Chrome           | Google, `storage.googleapis.com`                                                             | Google publishes no sum. framevise holds the one of the file it was tested with |
| uv                        | Astral, on GitHub                                                                            | The SHA-256 Astral publishes                                                    |
| Python 3.12, numpy, scipy | Astral and pypi.org, fetched by uv                                                           | The packages by the sums in `workers/audio/uv.lock`                             |
| Film tools                | npm                                                                                          | The SHA-512 npm publishes                                                       |
| Voices                    | pypi.org and GitHub for the packages, Hugging Face for the models                            | The packages by the sums in `uv.lock`; the models by a fixed revision           |
| Blender, Node             | Homebrew, if you have it                                                                     | By Homebrew                                                                     |

All but the last two go into the engine's own folder. The versions, addresses and sums are fixed in
[the source](../packages/spec/src/tools). A file with another sum is not installed. A press in the app names a tool
and never a command, and the engine takes it from the app's window alone. `framevise tools install` refuses to run without
a person at a terminal.

## What the agents may do

`framevise install` changes the folder you run it in. For Claude Code it writes to `.claude/settings.json`:

- **The Director answers you there.** In that folder it is the agent you talk to.
- **`framevise` commands run without asking you each time,** once you trust the folder. One of them,
  `framevise python`, runs a Python script that lies in the film or came with a skill, and such a script can do whatever you
  can. The app sets a folder up in this way too. To be asked each time, run
  `framevise install --host claude --no-permissions` in the folder, also when it is set up already.
- **Claude Code asks framevise before a tool is used,** with hooks that run `framevise hook`. This holds the steps: the
  Director writes words and makes nothing, no helper starts before its step is open, and a yes counts only when its words
  stand in what you wrote after the step was shown.

For OpenCode it makes the Director the default agent and allows `framevise` commands in the same way, in `opencode.jsonc`.
There are no such hooks there, so a yes counts only in the app.

For all else the rules of Claude Code or OpenCode hold, as you set them: which files the agents may change, which commands
they may run and where they may go on the web.

**All this stops haste, not malice.** The agents that make the film can run programs as you. A program that runs as you can
read the engine's token, or change files framevise relies on.

## A film's own code

The browser that draws a film gives its pages nothing but the film's files. But a film may bring scripts of its own, and an
earlier film is drawn by HyperFrames without these limits. Such code runs as you and can read any file you can read, your
keys included. Only open films you trust.

The same holds for a folder somebody gives you. Its `.claude/`, `.opencode/` and `.fv/` say what runs and what `framevise
uninstall` removes. Look at them before you start an agent there.

**Settings in the folder.** The `framevise` command takes none from the `.env` files, `bunfig.toml`, `tsconfig.json` or
`jsconfig.json` of the folder it is run in or of those above it. To set `FRAMEVISE_HOME` or `FRAMEVISE_ENGINE`, export it in
your shell.

If you run framevise from source, this holds when you call it as `framevise`, not through `bun run` or `bun <path>`. Bun also
reads `package.json` there before framevise starts. When something in one is wrong, Bun may print a part of it, control
codes included. It runs no code and changes no setting, and framevise cannot stop it.

## Keys and money

framevise 0.1 needs no key, and no command of it spends money. The team works on your Claude Code or OpenCode account and
counts against its limits.

If you have ElevenLabs' own command on your Mac, an agent can run it under your account. The agents are told to say what it
costs and to ask you each time. framevise does not enforce that, so set a limit on the account too.

Keys for framevise itself belong in `~/Library/Application Support/framevise/secrets.env`, one `NAME=value` on a line. Only
the ElevenLabs voice will read it, and that one is not connected yet. If you make the file, close it to others:

```sh
chmod 600 ~/Library/Application\ Support/framevise/secrets.env
```

framevise leaves the ElevenLabs key out of the environment of the engine it starts, and does not remove this file when you
uninstall.

## Report a problem

If you found a way to harm somebody with framevise, please do not open a public issue. On GitHub, open the repository's
**Security** tab and click **Report a vulnerability**. If the button is not there, write to
[@silentthreadhq](https://x.com/silentthreadhq) on X that you have something to report, without saying what.
