---
name: fv-tools
description: "What each program on this computer gives a film, and how to suggest one that is missing. Use before you promise a voice, a song sample or 3D, and when framevise says that something is not on this computer."
metadata:
  version: 1.0.0
---

# Tools

Some things a film can have need a program that framevise does not bring. **Look before you promise.** `framevise next` names what is missing and matters now; `framevise tools` shows all of it, with size and licence. What is not there does not exist for this film until the user has installed it: no sample "in a minute", no row on a sheet that needs it.

| Tool | Gives | Needed when | Without it |
|---|---|---|---|
| `voices` | a free voice, Kokoro, that speaks English on this computer | somebody has to say something, and the user has no recording of their own | the user reads the lines into their phone; or words on the screen and a song |
| `film-tools` | small libraries: real 3D, thousands of moving things, things that fall and collide, Lottie, letters as shapes | the idea lives from one of these | drawn by hand, SVG or canvas: enough for most films |
| `ffmpeg`, `browser`, `uv` | every picture, clip and mix | always | no film: suggest the missing one first |

Voices in other languages, Blender and Node: do not suggest them.

## Suggest it

`framevise suggest voices --why 'So that you hear the old man tell it, in two voices to choose from.'`

- **You never install, and you never ask a helper to.** The user sees your sentence in the app with one button, the size and who makes it.
- **One sentence, about this film:** what they will hear or see with it. No word about packages or models. If they ask in the chat, say what it is for, how big it is, who makes it and that it is free: `framevise tools` has it.
- **Only what this film needs,** and only when it is needed next. Nice to have is no reason.
- **One at a time.** The next one can come when this one is ready or refused.
- **A no stands for this film.** Take the last column of the table, and do not come back to it.

Then go on with what does not need it, with `framevise wait` in the background (in OpenCode without it: the news comes by itself). It ends when the tool is ready, when it failed or when the user said no: go on by yourself from there, without asking again. Ready: make at once what you suggested it for.

## What costs money

A paid service such as ElevenLabs is never suggested in this way. It is a question to the user, with its price, and only where the free way is not good enough for this film: "The free voice cannot whisper. One from ElevenLabs can, for about ... of your credits. Shall I?" Nothing is bought or used before the yes.
