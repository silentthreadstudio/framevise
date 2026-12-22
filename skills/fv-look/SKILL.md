---
name: fv-look
description: Directs a framevise film's look from the approved concept, as stylesheet.md plus the palette and type tokens and text floors in film.json. Use on the look step, or when the owner sends notes on the look. Not for concept options, styleframes, beats or animation code.
license: Apache-2.0
metadata:
  version: 0.1.0
---

# Look

## Approved

Take the option the owner picked (`concepts.md`, `concept.json`). If unsure which, ask and
stop.

Its `sentence`, `bar`, `medium` and `limits` are fixed. If a good look needs one to change, say
which and why, write nothing and stop.

## Write `stylesheet.md`

- **Technique:** its name, and why it carries this subject.
- **Palette:** each colour with its role.
- **Drawing:** how lines and shapes are made. For each main thing the film shows (people and places
  too), above all the hardest to draw: what each is built from and must never look like, and how we
  recognise a place. "Small bees" decides nothing; "three-part striped body, two wings, legs gripping
  comb, never a dot" does.
- **Type:** faces, sizes, uses. Copy each font and its licence text into `fonts/`. Use only
  fonts from the owner or this machine whose licence (beside the file or in its name table) allows
  the copy; installed is not enough. Download nothing; if none will do, ask.
- **Composition:** for each format, the side or view of the subject we see, its share of the frame's
  width and height (enough to read its parts), and where titles and captions sit.
- **Motion:** every element moves with intent, every transition has a cause, no still held
  over 1 second.
- **Not this:** what would make it look like a template or like the last film.

## Write `film.json`

Change only these fields:

- `world.tokens`: the stylesheet's palette and type, as flat name and string pairs;
- `formats.<id>.floors` of the existing formats: `textPx`, `labelCapPx` and, when code is
  shown, `codePx`. Never below a 40 px cap height on a 1080 px short side.

Write only `fonts/` and the step's `expects` files.
