<h1>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/pictures/logo-on-dark.svg">
    <img src="docs/pictures/logo-on-light.svg" alt="framevise" width="360">
  </picture>
</h1>

**Directed, not generated.**

A film is not one prompt. framevise gives you a Director and a small team of agents, inside the Claude Code or
OpenCode you already have. They take your idea through six steps, and each step waits for your yes in the app.

No video model makes the picture. The team writes each scene as code and framevise's own render engine draws it:
motion graphics, films with a voice, films that explain something true. What you do not like can be changed.

This is 0.1, a beta, and only for Macs with an Apple chip. Use it in Claude Code. In OpenCode it is still an
experiment: [what is missing there](docs/install.md#opencode-is-an-experiment).

## How a film goes

| Step              | What you get to see                                                                                                 |
| ----------------- | ------------------------------------------------------------------------------------------------------------------- |
| **1. Intent**     | Your film in one or two sentences, with quick grey sketches. A raw idea comes back as up to three ways it could go. |
| **2. Explore**    | What the team found: songs, looks, facts with their sources, first tests. Then two or three films it could be.      |
| **3. Film Plan**  | The whole film in grey sketches, with its real seconds and its sound.                                               |
| **4. Look**       | The same seconds in two or three looks, side by side.                                                               |
| **5. Big moment** | The moment the film is made for, with its sound, before the rest is made.                                           |
| **6. Film**       | All of it.                                                                                                          |

Write on a frame, a scene or a sound what bothers you, and the team works on that part. The next step opens only
after your yes, and framevise takes it from the app, or from words you really wrote in the chat.

## Install

You need Claude Code, signed in, or OpenCode 2.6.4 or later. Then, in a terminal:

```sh
curl -fsSL https://github.com/silentthreadstudio/framevise/releases/latest/download/install.sh | sh
```

It puts Framevise into Applications and the `framevise` command into `~/.local/bin`. It asks for no password and
changes none of your settings. If your terminal does not look in that folder yet, it prints the line that adds it.

You can read [the script](scripts/pack/install.sh) first, or [download the app](docs/install.md#the-download) yourself.
Apple has not checked the app, so your Mac stops a downloaded one the first time:
[how to open it](docs/install.md#why-your-mac-warns-you).

## Make your first film

1. **Open Framevise.** It takes you through the first steps: the `framevise` command, which the install command has added
   already; the place where you want framevise; and the tools, 270 MB, with one button.
2. **Open the Director.** Type this in a terminal, in any folder:

   ```sh
   framevise
   ```

   It opens Claude Code or OpenCode with the Director. If you chose one project as the place, go to that project's folder
   first. Claude Code asks whether you trust the folder. Until you say yes, it asks again before each thing framevise does.
3. **Say what you want,** in your own words: _Make a 30 second video about why bread smells so good._

The film appears in the app by itself. From there you look and decide.
You can do the first steps [in the terminal](docs/install.md#in-the-terminal) too.

### Where you want framevise

| Place              | What you get                                                                                         |
| ------------------ | ---------------------------------------------------------------------------------------------------- |
| **Its own folder** | `~/Framevise`, for videos and nothing else. Take this one if you are not sure.                       |
| **One project**    | The Director answers in that project, and its videos are made there.                                 |
| **Everywhere**     | You can call the Director in all your projects. Claude Code and OpenCode open as before without him. |

What each one writes, and how to take it out again: [the three places](docs/install.md#the-three-places).

## What it needs

- A Mac with an Apple chip and macOS 13 or later. The free voice needs macOS 15.
- Your own Claude Code or OpenCode account. The team works on it, and a film counts against its limits.
- About 1.1 GB of disk for the app and its tools. The voice takes 1.8 GB more.

framevise brings none of these tools itself. It fetches each from its makers when you press the button. The first
steps get all but the voices, which you can tick there:

| Tool                             | What for                                         | From                                 | To fetch |
| -------------------------------- | ------------------------------------------------ | ------------------------------------ | -------- |
| ffmpeg                           | Joins pictures and sound into a video            | Martin Riedl, who builds it for Macs | 57 MB    |
| Headless Chrome                  | Draws every picture, without a window            | Google                               | 105 MB   |
| uv, with Python, numpy and scipy | Mixes the sound                                  | Astral and pypi.org                  | 72 MB    |
| Film tools, optional             | Six small libraries for 3D, movement and letters | npm                                  | 36 MB    |
| Voices, optional                 | A free English voice that runs on your Mac       | Hugging Face, pypi.org and GitHub    | 1.8 GB   |

An ffmpeg or uv you already have is used. Your own Chrome is not touched.

## What works, and what does not yet

**Works:** films in 16:9, 9:16, 1:1 and 4:5, with a song, effects and a voice. Notes on what you see and hear. Export
as the original, a file to publish and a small one to send. The app offers framevise's watermark and outro on the last
two. Both are on until you switch them off. The original never has them.

**Not yet:**

- Windows, Linux and Macs with an Intel chip.
- Updates by themselves. Run the install command again.
- Other languages for the free voice, and any paid voice.
- The guard that holds the team to the steps, in OpenCode. A yes from the chat does not count there either: say it in the
  app. In Claude Code both work.
- Blender. The app can install it, and framevise does not drive it.
- Publishing. You get a file, and you post it.

framevise has been tested on macOS 26 only. Apple has not checked the app:
[what that means](docs/security.md#apple-has-not-checked-the-app).

## Remove it

Quit Framevise, then type this in a terminal. It works for a person only, not for an agent or a script:

```sh
framevise uninstall --everything
```

It says what goes and what stays, and asks once. Then drag the app to the Trash. Your films stay.
[More on removing](docs/install.md#remove).

## More

[Install, update, remove](docs/install.md) · [Security](docs/security.md) · [How it is built](docs/ARCHITECTURE.md) ·
[Contributing](CONTRIBUTING.md)

## Licence

Apache-2.0 ([LICENSE](LICENSE)), except [`workers/blender`](workers/blender), which is GPL-3.0-or-later. What
framevise is made with keeps its own licences: [NOTICES.md](NOTICES.md).
