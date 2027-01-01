# Install, update and remove framevise

You need a Mac with an Apple chip (M1 or later) and macOS 13 or later, and
[Claude Code](https://claude.com/claude-code), signed in, or [OpenCode](https://opencode.ai) 2.6.4 or later. The team
works on your account there, and a film counts against its limits.

- [The install command](#the-install-command)
- [The download](#the-download)
- [First steps](#first-steps)
- [The three places](#the-three-places)
- [The tools](#the-tools)
- [In OpenCode](#in-opencode)
- [Update](#update)
- [Remove](#remove)
- [Run from source](#run-from-source)

## The install command

```sh
curl -fsSL https://github.com/silentthreadstudio/framevise/releases/latest/download/install.sh | sh
```

It fetches about 185 MB. In this order it

1. looks whether this Mac can run Framevise;
2. fetches the app and the list of sums from the newest release, and compares them. If the sum of the app is another
   one, it installs nothing;
3. puts `Framevise.app` into Applications, or into the Applications folder of your home when you may not write to the
   Mac's;
4. links the command, `~/.local/bin/framevise`, to the program inside the app;
5. opens the app, which goes on with the [first steps](#first-steps).

It asks for no password and refuses `sudo`. A program of yours that is already called `framevise` is left alone.

**If your terminal does not find `framevise`,** it does not look in `~/.local/bin` yet. framevise edits none of your
shell's settings, so the script prints the line that does it, and the app shows you one too. With zsh, the Mac's
default:

```sh
echo 'export PATH="$HOME/.local/bin:$PATH"' >> ~/.zprofile
```

Then open a new terminal window. Claude Code or OpenCode has to be started in one where `framevise --version` answers.

## The download

The same app, fetched with a browser.

1. Get `Framevise-<version>-arm64.dmg` from the
   [newest release](https://github.com/silentthreadstudio/framevise/releases/latest).
2. Open it and drag **Framevise** onto **Applications**. It cannot work from the disk image. If you open it there, it
   offers to move itself: **Move it for me**. An older Framevise in Applications then goes to the Trash.
3. Open Framevise from Applications. Your Mac asks once, as described below.
4. Go on with the [first steps](#first-steps). The app adds the `framevise` command there.

### Open it the first time

An app from the browser needs your word once. With the install command you skip this.

1. Open Framevise. In the message, click **Done**, not **Move to Trash**.
2. Open **System Settings**, then **Privacy & Security**, and scroll down to **Security**.
3. Next to Framevise, click **Open Anyway** and confirm that it is you. If your Mac asks once more, click
   **Open Anyway** again.

**If Open Anyway does not open it,** run this in a terminal and open Framevise again. It takes the mark "downloaded from the
internet" off this one app, so your Mac does not ask about it any more:

```sh
xattr -dr com.apple.quarantine /Applications/Framevise.app
```

On a Mac that your company manages, ask the people who look after it first.

The **Open Anyway** button stays for about an hour. If it is gone, open Framevise again. You do this once for each version you
download.

**Why your Mac asks.** Apple reviews apps whose makers pay for its developer programme. framevise is free and open source,
and is not in it yet. If the project finds enough support, we will send the app to Apple for review, and this step goes
away. Until then you can read [what was checked and how](SECURITY.md#who-checked-the-app).

### Check the download

Each release has a file `SHA256SUMS`. Run this and compare the 64 characters with the ones in it:

```sh
shasum -a 256 ~/Downloads/Framevise-<version>-arm64.dmg
```

If one character differs, delete the file. The sum shows that the file arrived whole. It does not show who made it.

## First steps

Open Framevise. It starts framevise's engine by itself. The first start after an install or an update can take a minute,
because your Mac then checks all of the program.

As long as you have no film, the app takes you through four steps. What is done already it passes over.

1. **Command.** Claude Code and OpenCode call `framevise` to make your film. **Add it for me** links it at
   `~/.local/bin/framevise`. After the install command it is there already. If your terminal does not look in that
   folder, the app shows a line to paste once, and goes on when it works.
2. **Place.** Where you want framevise: **Its own folder**, **One project** or **Everywhere**. Its own folder is
   `~/Framevise` unless you choose another. If you are not sure, take that one. You can read
   [what each one does](#the-three-places). If you have both Claude Code and OpenCode, you say which one makes your films.
3. **Tools.** One button gets the four a first film works with, one after the other, about 270 MB: Headless Chrome,
   ffmpeg, uv and the film tools. It skips what you have already. Open one to read what it is, who makes it and where
   it comes from. You can tick the free voice too, 1.8 GB more. Keep Framevise open until all are there.
4. **First film.** The app shows two things to copy: the line that opens the Director, which is `framevise` in most cases,
   and a sentence to try. Say that one, or your own idea.

The film then opens in the app by itself, and there you look and decide. When a step waits for you, your Mac tells you
with a notification, if you allow it. You may close the app while the team works. The engine goes on until you shut down
or restart the Mac.

Later you find the command, the place and all tools under **Tools**, with the voices and Blender, which can wait until a
film asks for them.

### In the terminal

The same without the app's steps. First set up [one of the three places](#the-three-places). Then `framevise tools` lists
the tools, and `framevise tools install <id>` gets one of them: `browser`, `ffmpeg`, `uv` or `film-tools`. It says what it
fetches and asks once.

## The three places

framevise is a team of agents and the skills they work with. They are small text files, and Claude Code or OpenCode has to
find them. You choose where they go. The app asks you, or you type one of these:

| Place              | Set it up                                                                  |
| ------------------ | -------------------------------------------------------------------------- |
| **Its own folder** | `framevise install --host claude --scope folder`                           |
| **One project**    | In the project's folder: `framevise install --host claude --scope project` |
| **Everywhere**     | `framevise install --host claude --scope user`                             |

For OpenCode, write `opencode` in place of `claude`. You can have more than one place, and both programs in the same one.
`framevise install --ways` shows what is set up where, and changes nothing.

**Its own folder.** This makes `~/Framevise` and writes the team into it. You go there for videos and for nothing else.
In that folder the Director answers you, also when you open it with `claude` alone. Your other folders stay as they are.

**One project.** This writes the same into the project you are in. The Director then answers there in place of the usual
Claude Code or OpenCode, and the project's videos are made in it. If the project already names an agent of its own, that
one stays, and `framevise` opens the Director. Your home folder cannot be the project, since the Director would then answer in
every folder below it.

**Everywhere.** This puts the team beside your own agents and skills, and changes none of your settings. Plain `claude` and
`opencode` open as before, without the Director. You call him with `framevise`. New videos go to `~/Framevise`, never into
the project you are in, unless that project is set up itself. The price in Claude Code: every chat, in every project, lists
framevise's skills and agents, also where you make no video. OpenCode reads the skills of Claude Code too. Set up for
OpenCode itself, only the chats with the Director see them.

What exactly is written, by place and program:

| Place                                 | Claude Code                                                                             | OpenCode                                                                                                           |
| ------------------------------------- | --------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| **Its own folder** or **One project** | `.claude/agents`, `.claude/skills`, `.claude/rules/fv-loop.md`, `.claude/settings.json` | `.opencode/agents`, `.opencode/skills`, `.opencode/plugins/fv-plugin.js`, `.opencode/fv-loop.md`, `opencode.jsonc` |
| **Everywhere**                        | `~/.claude/agents`, `~/.claude/skills`                                                  | `~/.config/opencode/agents`, `~/.config/opencode/skills`, `~/.config/opencode/plugins/fv-plugin.js`                |

framevise's own files begin with `fv-`. In a settings file that is there already it adds its lines and leaves yours. Beside
them lies a folder `.fv` (for **Everywhere**, in your home folder). It says what was written, so that it can be taken out again.

### What `framevise` opens

Type `framevise` in a terminal, and it opens Claude Code or OpenCode with the Director. It looks for him in this order:

1. in the folder you are in, or one above it, if that is set up;
2. everywhere, if you chose that. Then it opens in the folder you are in;
3. in framevise's own folder, and opens there, wherever you are.

If both programs can open him, it asks once which one you want and remembers it. `framevise --with claude` or
`framevise --with opencode` changes that. With Claude Code you can say your idea at once, in quotes:
`framevise "a video about bread"`.

This is for you at a terminal. When an agent or a script types `framevise`, it gets the list of commands.

**Everywhere, without `framevise`.** In Claude Code, start `claude --agent fv-director`. It then asks you before each
`framevise` command, because your settings were left alone. In OpenCode, choose fv-director in the chat with Shift+Tab or
`/agents`.

## The tools

framevise brings none of these itself. It fetches each from its makers when you press the button. The app and its tools
take about 1.1 GB, and the voice 1.8 GB more.

| Tool                             | What for                                         | From                                 | To fetch |
| -------------------------------- | ------------------------------------------------ | ------------------------------------ | -------- |
| ffmpeg                           | Joins pictures and sound into a video            | Martin Riedl, who builds it for Macs | 57 MB    |
| Headless Chrome                  | Draws every picture, without a window            | Google                               | 105 MB   |
| uv, with Python, numpy and scipy | Mixes the sound                                  | Astral and pypi.org                  | 72 MB    |
| Film tools, optional             | Six small libraries for 3D, movement and letters | npm                                  | 36 MB    |
| Voices, optional                 | A free English voice, from macOS 15 on           | Hugging Face, pypi.org and GitHub    | 1.8 GB   |

An ffmpeg or uv you already have is used. Your own Chrome is not touched.

## In OpenCode

The team, the steps and the app are the same. framevise is asked before the team uses a tool, stops work on a step you have
not opened yet, and brings what you write in the app into the chat, also while the Director rests. In OpenCode a small
plugin does that, `fv-plugin.js`. It acts in chats with the Director and in no other.

- **Your first message** goes into the chat, not behind `framevise`.
- **Use the model family you like.** We made whole films with Claude, DeepSeek and Qwen. It does not have to be the biggest
  model. Two things count: it sees pictures, because the team looks at what it drew and repairs it, and it reasons well,
  because the Director plans the film and judges the work. Claude Sonnet and DeepSeek V4.1 are good Directors, and so is
  a model with similar abilities.
- **With Claude Code in the same place,** OpenCode finds the team twice and uses its own copy. It needs nothing from
  `.claude`, and works the same when it is told not to read that folder.

## Update

When there is a new version, **Update to** and its number stand at the top right of the app. Press it, then **Update now**.
You can go on while it downloads. Then Framevise closes, and the new version opens by itself. If your team is working, it
waits until they are done. Your films, your comments and your tools stay.

The `framevise` command, and the agents and skills in every place you set up, are updated with it. A file you edited
yourself is kept, and the new version of it is put into `.fv/pending/`.

Claude Code and OpenCode read the agents, the skills and the plugin when they start. Close a chat with the Director that was
open during the update, and open it again: `claude --continue` or `opencode --continue` goes on where you were.

The app asks GitHub once a day whether there is a new version, and
[says nothing about you](SECURITY.md#new-versions). To switch that off, open **Tools** and set **Look for new versions** to
Off.

**By hand.** Quit Framevise and run the install command again. It replaces the app and keeps your films, your tools and what
framevise remembers. An engine that is making something finishes that first. The next start is the new version.

The agents and skills are not updated that way. Do that for each place you set up:

| Place              | Update it                                   |
| ------------------ | ------------------------------------------- |
| **Its own folder** | `framevise update --scope folder`           |
| **One project**    | In the project's folder: `framevise update` |
| **Everywhere**     | `framevise update --scope user`             |

Here too a file you edited is kept, unless you say yes to replacing it.

## Remove

**One place.** This takes out what framevise wrote there. Your films stay, and so do your own files and settings. If you
edited one of framevise's files, it goes too, so that nothing of framevise works on. Your text of it is kept in
`.fv/kept`, and the command says where:

| Place              | Remove it                                      |
| ------------------ | ---------------------------------------------- |
| **Its own folder** | `framevise uninstall --scope folder`           |
| **One project**    | In the project's folder: `framevise uninstall` |
| **Everywhere**     | `framevise uninstall --scope user`             |

**All of it.** Quit Framevise. Then type this in a terminal, before you delete the app, because the command lies inside
it:

```sh
framevise uninstall --everything
```

It says what goes, how much that is and what stays, and asks once. This is for a person at a terminal. An agent or a
script that runs it is told what would go, and nothing is removed. If the engine is making something, that is stopped.

If you moved a folder for films after it was set up, run `framevise uninstall` in it first.

| Goes                                                          | Stays                                                                   |
| ------------------------------------------------------------- | ----------------------------------------------------------------------- |
| The engine, and its record of your films' steps and approvals | Your films                                                              |
| The tools, libraries and voice models framevise fetched       | Tools that came from elsewhere, such as Homebrew                        |
| The command in `~/.local/bin`                                 | The app                                                                 |
| What framevise added to each of its places                    | Your text of framevise's files that you edited, in `.fv/kept`           |
|                                                               | `secrets.env`, if you wrote keys into one, and voice takes you paid for |

Then drag Framevise to the Trash, and delete `~/Library/Application Support/Framevise App`, which holds the app's own
data and notes you have not sent.

If you added a line to your shell's profile, take it out yourself.

## Run from source

For those who want to change framevise. You need git and [Bun](https://bun.sh) 1.5 or later.

```sh
git clone https://github.com/silentthreadstudio/framevise.git
cd framevise
bun install
cd packages/cli
bun link
export PATH="$(bun pm bin -g):$PATH"
```

`bun link` makes `framevise` a link to your checkout, so keep the checkout. It ends by suggesting
`bun link @framevise/cli`: ignore that, the command is already linked. The `export` line lasts for that terminal. For new
ones too, with zsh:

```sh
bun pm bin -g >/dev/null && echo "export PATH=\"$(bun pm bin -g):\$PATH\"" >> ~/.zshrc
```

From here [First steps](#first-steps) holds, with three differences. The app starts with `bun run start` in
`packages/desktop`; the first time, that downloads Electron, about 115 MB. It does not start the engine by itself: press
**Start framevise**. And it has no step for the command, which you have just linked.

A checkout and an installed Framevise share one engine and its folder. To keep them apart, set `FRAMEVISE_HOME` to
another folder in the terminal you work in. Keep its path short, since the engine's socket lies in it.

To build the app as it is shipped, run `bun run package` in `packages/desktop`. It needs Apple's command line tools and
writes to `packages/desktop/out`. An app you built yourself opens without the warning.

### Remove a checkout

```sh
framevise uninstall --everything
[ "$(readlink "$(bun pm bin -g)/fv")" = framevise ] && rm "$(bun pm bin -g)/fv"
cd /path/to/framevise/packages/cli
bun unlink
```

The second line removes the short name `fv`, if `framevise install` made it. Then delete the checkout.
