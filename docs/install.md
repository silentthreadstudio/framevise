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
5. opens the app.

It asks for no password and refuses `sudo`. A program of yours that is already called `framevise` is left alone.

**If your terminal does not find `framevise`,** it does not look in `~/.local/bin` yet. framevise edits none of your
shell's settings, so the script prints the line that does it. With zsh, the Mac's default:

```sh
echo 'export PATH="$HOME/.local/bin:$PATH"' >> ~/.zprofile
```

Then open a new terminal window. Claude Code or OpenCode has to be started in one where `framevise --version` answers.

## The download

The same app, without a terminal.

1. Get `Framevise-<version>-arm64.dmg` from the
   [newest release](https://github.com/silentthreadstudio/framevise/releases/latest).
2. Open it and drag **Framevise** onto **Applications**. It has to lie there: opened from the disk image, it asks to be
   moved first.
3. Open Framevise from Applications. Your Mac warns you once, as described below.
4. Your agent needs the `framevise` command too. If it is not there, link it in a terminal:

   ```sh
   mkdir -p ~/.local/bin
   ln -s /Applications/Framevise.app/Contents/Resources/framevise/bin/framevise ~/.local/bin/framevise
   ```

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

1. **Open Framevise.** It starts framevise's engine by itself. The first start after an install or an update can take a
   minute, because your Mac then checks all of the program.
2. **Get the tools.** Under **Tools** you see what a film needs and how it stands. Open a part to read what it is, how
   large it is, who makes it and what the button does, then press **Install for me**. Needed for every film: ffmpeg,
   the browser that draws the pictures, and uv, which runs the sound tools. The rest can wait until you want it.

   In a terminal, `framevise tools` shows the same list and `framevise tools install ffmpeg` gets one of them.
3. **Set up a folder for your films.** Give them one of their own, since the Director answers you in it:

   ```sh
   mkdir -p ~/Framevise
   cd ~/Framevise
   framevise install --host claude
   ```

   For OpenCode it is `framevise install --host opencode`. This writes the agents, the skills and a few settings into
   that folder ([which ones](security.md#what-the-agents-may-do)).
4. **Start `claude` or `opencode` there and say what you want.** Claude Code asks whether you trust the folder. Until
   you say yes, it asks before each `framevise` call.
5. **Look and decide in the app.** The film opens there by itself. When a step waits for you, your Mac tells you with
   a notification, if you allow it.

You may close the app while the team works. The engine goes on until you shut down or restart the Mac.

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

**All of it.** Quit Framevise. Then type this yourself in a terminal, before you delete the app, because the command
lies inside it:

```sh
framevise uninstall --everything
```

It says what goes and how much that is, and asks once. At the end it says what is left.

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

From here [First steps](#first-steps) holds, with two differences. The app starts with `bun run start` in
`packages/desktop`; the first time, that downloads Electron, about 115 MB. And it does not start the engine by itself:
press **Start framevise**.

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
