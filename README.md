<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/pictures/logo-on-dark.svg">
    <img src="docs/pictures/logo-on-light.svg" alt="framevise" width="420">
  </picture>
</p>

<h3 align="center">Directed, not generated.</h3>

<p align="center">
  Make videos with your coding agent. You direct, and a team of agents makes the film.
</p>

<p align="center">
  <a href="https://framevise.silentthreadstudio.com">Website</a> ·
  <a href="showcase">Showcase</a> ·
  <a href="docs/install.md">Install</a>
</p>

<p align="center">
  <a href="showcase"><img src="docs/pictures/films.webp" alt="Twelve films made this way, playing side by side: a letter made of honey, a bank card on a record, a page of toy bricks, a paper sun, a taxi in a city at night and more." width="100%"></a>
</p>

No video model drew any of this. A team of agents wrote each film as code, scene by scene, and the code was drawn
frame by frame. So you can change one second and keep the rest.

## What framevise is

Ask a coding agent for a video, and you get a video. It looks like everybody else's, because nobody asked what you meant,
nobody looked around first, and nobody showed you anything before it was done.

framevise puts a film studio's way of working around your agent. It is three things:

- **A process.** Six steps, from your first sentence to the finished film. Each ends with something you can see or hear,
  and the next one waits for your yes.
- **A team.** A Director you talk with, and six agents with their own jobs and 30 skills: story, camera, movement, light,
  type, sound, research and more.
- **An app.** There you watch, compare, point at what bothers you, and say yes.

It works inside [Claude Code](https://claude.com/claude-code) or [OpenCode](https://opencode.ai), on the account you
already have.

## Start

```sh
curl -fsSL https://github.com/silentthreadstudio/framevise/releases/latest/download/install.sh | sh
```

Framevise opens and gets you ready. Then type `framevise` in a terminal, and say what you want:

> Make a 30 second video about why bread smells so good.

You need a Mac with an Apple chip, and Claude Code or OpenCode. [More about installing](docs/install.md).

## The app

<img src="docs/pictures/app.webp" alt="The Film page of the app. A yellow box marks the moon on the picture, and beside it stands the comment: Make the moon bigger, and let it swing longer. Below are the scenes of the film, and above its six steps." width="100%">

**Point at it, and say what bothers you.** Mark a corner of a frame, a scene, or a part of the voice, the music or the
effects. Collect several comments and send them together. The team changes that part, and answers each comment beside the
film.

<img src="docs/pictures/change.webp" alt="An example. Somebody marks a corner of a frame and writes: Make it drip more. The Animator answers: On it. Then the honey runs." width="100%">

<table>
  <tr>
    <td width="50%"><img src="docs/pictures/explore.webp" alt="Explore: three different films that the same idea could be, as grey sketches."><br><b>Explore</b> brings films your idea could be. You take one, or mix them.</td>
    <td width="50%"><img src="docs/pictures/plan.webp" alt="The Film Plan: the first of nine moments, as a grey sketch with its seconds."><br><b>The Film Plan</b> plays the whole film in grey sketches, with its song.</td>
  </tr>
  <tr>
    <td><img src="docs/pictures/look.webp" alt="Look: the same seven seconds in three looks."><br><b>Look</b> shows the same seconds in two or three looks.</td>
    <td><img src="docs/pictures/frames.webp" alt="The frames of the film, standing one behind the other like cards."><br><b>Frames</b> lets you go through the film picture by picture.</td>
  </tr>
</table>

## Six steps, and each waits for your yes

| Step                   | What you get                                                                                                 |
| ---------------------- | ------------------------------------------------------------------------------------------------------------ |
| **1. Intent**          | You say it in your own words. Your film comes back in two sentences, with quick grey sketches.               |
| **2. Explore**         | The team goes looking: songs, looks, facts with their sources, first tests. You like, refuse, or write back. |
| **3. Film&nbsp;Plan**  | The whole film in grey sketches, with its real seconds and its sound.                                        |
| **4. Look**            | The same seconds in two or three looks, side by side.                                                        |
| **5. Big&nbsp;moment** | The moment the film is made for, finished, before the rest is made.                                          |
| **6. Film**            | All of it. You go through it frame by frame until it is right.                                               |

[How one film went, from the first sentence to the last yes](https://framevise.silentthreadstudio.com/how-it-works).

## The team

<img src="docs/pictures/team.webp" alt="The seven of the team at work: Director, Researcher, Scout, Art director, Animator, Sound maker and Viewer." width="100%">

You talk with the Director, and the Director sends the others to work. You see them in the app while they do it.

## What you can make

- **A launch** for a product, an app or a website, also when it is only an idea yet.
- **Something explained**, with facts that come with their sources, or numbers measured on your own computer.
- **A story or a character** that wants something, and that you want to see again.
- **A series** that keeps its look, or a film that looks like nothing you made before.

It can be flat or 3D, drawn by hand, made of photos, letters or a thousand small things, upright, square or wide. Bring
your own pictures, logo, songs and recordings, or let the team find some that may be used, with their credits.

**It has sound from the plan on.** There is a free English voice that speaks on your Mac, and the team compares songs for
you and makes the effects. If you have ElevenLabs on your computer, tell the Director to use it. You are asked before it
costs you anything.

**At the end you get** the full film, a smaller file to publish and a small one to send. The film stays code in your own
folder, so you can open it again next month and change one word.

## Showcase

Each film has its recipe: what stays, what has to be new every time, and how it moves. Bring your own idea, and another
film comes out.

| Launch a product                    | Tell a story                                 | Create a character                         | Explain, or show an app             |
| ----------------------------------- | -------------------------------------------- | ------------------------------------------ | ----------------------------------- |
| [Lío](showcase/lio/recipe.md)       | [One circle](showcase/circle/recipe.md)      | [The last panel](showcase/panel/recipe.md) | [LLM film](showcase/llm/recipe.md)  |
| [Bricks](showcase/bricks/recipe.md) | [The cursor](showcase/cursor/recipe.md)      | [Hey, you](showcase/hey/recipe.md)         | [Hey Juno](showcase/juno/recipe.md) |
| [Orbe](showcase/orbe/recipe.md)     | [Sign here](showcase/sign/recipe.md)         |                                            |                                     |
| [Brota](showcase/brota/recipe.md)   | [Forty-seven noes](showcase/noes/credits.md) |                                            |                                     |

Watch them [on the website](https://framevise.silentthreadstudio.com/recipes).

## Good to know

**What does it cost?** framevise is free and open source. The team works on your Claude Code or OpenCode account, and
counts against its limits.

**Which model does it need?** One that sees pictures and reasons well. We made whole films with Claude, DeepSeek and Qwen,
and it does not have to be the biggest model. [More about models](docs/install.md#in-opencode).

**Where are my films?** On your Mac, in a folder you choose. What the agents read and write goes to the model you use, as
always in Claude Code and OpenCode. [What framevise may do on your computer](docs/SECURITY.md).

**How do I get a new version?** The app tells you, and brings it when you press.

**How do I remove it?** Run `framevise uninstall --everything`, then move the app to the Trash. Your films stay.

## More

[Install, update, remove](docs/install.md) · [Security](docs/SECURITY.md) · [Contributing](CONTRIBUTING.md) ·
[Ideas and bugs](https://github.com/silentthreadstudio/framevise/issues)

framevise is made by [Silent Thread](https://silentthreadstudio.com). The code is under
[Apache-2.0](LICENSE), and what it is made with keeps [its own licences](NOTICES.md).
