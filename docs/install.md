# Install framevise

## The command line

The `framevise` command is what makes films. It installs from a source checkout: follow
[Start](../README.md#start) in the README. No package is published.

## The desktop app on macOS

The desktop app, called Framevise, is for reviewing a film. It is optional: every approval also opens in a
browser. It needs a Mac with Apple silicon and macOS 13 or later.

The app is **unsigned for now**. It has no Apple Developer ID signature and Apple has not notarised it, so
macOS blocks it the first time you open it, until you allow it once. [security.md](security.md) explains why
and how to check that your download is the one that was built.

**The built app holds no engine yet.** The engine is the part of framevise that keeps and renders your films.
The app shows them while an engine runs, and it cannot start one itself until it is packaged with one. The
engine starts with your first film, when your agent makes it. After a restart of the Mac, any framevise command
in a film's folder starts it, such as `framevise status`. The window then finds it by itself.

If you have a source checkout, you do not need to build the app: run `bun run start` in `packages/desktop`.
The first run downloads Electron, and the window has a button that starts the engine.

The app keeps its own data, such as the notes you have not sent, in
`~/Library/Application Support/Framevise App`.

No download is published yet, so to have an app you can open from Finder you build it on your own Mac:

- [From source](#build-from-source)
- [From a local Homebrew cask](#from-a-local-homebrew-cask)

The DMG steps below are for a release that publishes one.

### From the DMG

1. Download `Framevise-<version>-arm64.dmg`.
2. Check its SHA-256 in Terminal:

   ```sh
   shasum -a 256 ~/Downloads/Framevise-<version>-arm64.dmg
   ```

   Compare the 64 characters it prints with the SHA-256 published next to the download. If they differ,
   delete the file and don't open it.
3. Open the DMG and drag **Framevise** onto **Applications**. Eject the DMG.
4. Open Framevise from Applications, then allow it as described in [First open](#first-open).

### First open

You do this once for each version you install.

1. Open Framevise. macOS says "Framevise" Not Opened, because Apple could not check it for malware.
   Click **Done**, not **Move to Trash**.
2. Open **System Settings** › **Privacy & Security** and scroll down to **Security**. It says "Framevise" was
   blocked to protect your Mac.
3. Click **Open Anyway** and confirm with your password or Touch ID.
4. In the next dialog, click **Open Anyway** again. Framevise opens. From now on it opens like any other app.

The **Open Anyway** button stays there for about an hour after the blocked attempt. If you don't see it, open
Framevise again and go back to step 2.

If you checked the SHA-256 and prefer Terminal, this clears the quarantine flag instead, and the app then
opens without the prompt:

```sh
xattr -dr com.apple.quarantine /Applications/Framevise.app
```

### From a local Homebrew cask

framevise has no cask in Homebrew's official repository, which disables casks that fail Gatekeeper's
checks. You can build the app and install it through a cask in a local tap. The tap is a folder in your own
Homebrew and is never published. It needs [Homebrew](https://brew.sh) and a source checkout (see
[Build from source](#build-from-source)).

```sh
cd packages/desktop
bun run package       # builds out/Framevise-<version>-arm64.dmg
bun run cask write    # writes the cask for that DMG into the local tap local/framevise
brew install --cask local/framevise/framevise
bun run cask check    # the installed app's bundle id, version and CDHash must match the build
```

Homebrew marks the installed app as quarantined, so the first open goes through [First open](#first-open).
Uninstall with `brew uninstall --cask framevise`.

### Build from source

You need [Bun](https://bun.sh) 1.5 or later and git.

```sh
git clone https://github.com/silentthreadstudio/framevise.git
cd framevise
bun install
cd packages/desktop
bun run package
```

`bun run package` bundles the app and runs electron-builder. It writes the following to `packages/desktop/out/`:

- `mac-arm64/Framevise.app`: the app. Copy it to `/Applications`.
- `Framevise-<version>-arm64.dmg` and `Framevise-<version>-arm64-mac.zip`: the downloads.

An app you build yourself is not quarantined, so it opens without the Gatekeeper prompt.
