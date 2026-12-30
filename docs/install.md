# Install, update and remove framevise

You need a Mac with an Apple chip, macOS 13 or later, and [Claude Code](https://claude.com/claude-code) or
[OpenCode](https://opencode.ai) 2.6.4 or later, signed in.

- [The install command](#the-install-command)
- [The download](#the-download)
- [First steps](#first-steps)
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
3. Open Framevise from Applications. Your Mac warns you once, as described below.
4. Go on with the [first steps](#first-steps). The app adds the `framevise` command there.

### Why your Mac warns you

**What happens.** If you download Framevise with a browser, your Mac does not open it the first time. It says that
Apple could not check it for malware.

**Why.** Apple checks apps whose makers are in its paid developer programme. framevise is new and does not pay for it
yet. So Apple has not checked this app, and the Mac tells you so.

**How to open it.**

1. Open Framevise. In the message, click **Done**, not **Move to Trash**.
2. Open **System Settings**, then **Privacy & Security**, and scroll down to **Security**.
3. Next to Framevise, click **Open Anyway** and confirm that it is you. If your Mac asks once more, click
   **Open Anyway** again.

The button stays there for about an hour. If it is gone, open Framevise again. You do this once for each version you
download.

**With the install command there is no warning.** The Mac puts its mark on files from a browser, not on files fetched in
the terminal. Apple has not checked those either. The command compares the download with the sum in the release, and
installs nothing if they differ.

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
2. **Folder.** One folder for all your films, `~/Framevise` unless you choose another. **Use this folder** makes it and
   writes the agents, the skills and a few settings into it ([which ones](security.md#what-the-agents-may-do)). If you
   have both Claude Code and OpenCode, you say which one makes your films.
3. **Tools.** **Get all** fetches the four a first film works with, one after the other, about 270 MB: Headless Chrome,
   ffmpeg, uv and the film tools. Open one to read what it is, who makes it and where it comes from. Keep Framevise open
   until all are there.
4. **First film.** The app shows two things to copy: the line that starts your agent in the folder, such as
   `cd ~/Framevise && claude`, and a sentence to try. Say that one, or your own idea.

Claude Code asks whether you trust the folder. Until you say yes, it asks before each `framevise` call.

The film then opens in the app by itself, and there you look and decide. When a step waits for you, your Mac tells you
with a notification, if you allow it. You may close the app while the team works. The engine goes on until you shut down
or restart the Mac.

Later you find the command, the folder and all tools under **Tools**, with the voices and Blender, which can wait until a
film asks for them.

### In the terminal

The same without the app's steps. For OpenCode, write `opencode` in place of `claude`, so
`framevise install --host opencode`:

```sh
mkdir -p ~/Framevise
cd ~/Framevise
framevise install --host claude
```

`framevise tools` lists the tools, and `framevise tools install <id>` gets one of them: `browser`, `ffmpeg`, `uv` or
`film-tools`. It says what it fetches and asks once.

## Update

Quit Framevise and run the install command again. It replaces the app and keeps your films, your tools and what
framevise remembers. An engine that is making something finishes that first. The next start is the new version.

Then bring the agents and skills in each folder for films up to date:

```sh
cd ~/Framevise
framevise update
```

A file you edited yourself is kept, and the new version of it is put into `.fv/pending/`, unless you say yes to
replacing it.

## Remove

**From one folder.** This takes out what `framevise install` wrote there. Your films stay:

```sh
cd ~/Framevise
framevise uninstall
```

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
| What framevise added to each folder it knows                  | Files in there that you edited                                          |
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
