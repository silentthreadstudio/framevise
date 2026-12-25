---
name: fv-look
description: Directs a framevise film's look from the approved concept, as stylesheet.md plus the palette and type tokens and text floors in film.json. Use on the look step, or when the owner sends notes on the look. Not for concept options, styleframes, beats or animation code.
license: Apache-2.0
metadata:
  version: 0.2.0
---

# Look

## Approved

Take the option the owner picked (`concepts.md`, `concept.json`). If unsure which, ask and stop.

Its `sentence`, `bar`, `medium` and `limits` are fixed, and so is the grey film. How to choose
material, light and hour: `fv-light`; the picture: `fv-frame`. If a good look needs one to change,
say which and why, write nothing and stop.

## Write `stylesheet.md`

- **Technique:** its name, and why it carries this subject.
- **Palette:** each colour with its role.
- **Drawing:** how lines and shapes are made. For each main thing the film shows (people and places
  too), above all the hardest to draw: what each is built from and must never look like, and how we
  recognise a place. "Small bees" decides nothing; "three-part striped body, two wings, legs
  gripping comb, never a dot" does.
- **Type:** faces, sizes, uses. Copy each font and its licence text into `fonts/`. Use only fonts
  from the owner or this machine whose licence (beside the file or in its name table) allows the
  copy; installed is not enough. Download no file yourself (a web family that a page's `<style>`
  names is fetched by framevise); if none will do, ask.
- **Composition:** for each format, the side or view of the subject we see, its share of the frame's
  width and height (enough to read its parts), and where titles and captions sit.
- **Motion:** what the paint itself does (light, shadow, blur), each with its cause. The movement,
  the rests and the times are the grey film's, and stay.
- **Time to draw:** measured or not measured yet, as below.
- **Not this:** what would make it look like a template or like the last film.

## Time it

**Before a look is chosen, time a few frames of it at full size. The final render of a film of 30 to
45 s stays under 20 minutes. Tell the time together with the look. A look that needs hours is not
offered.** CONFIRMED by the person whose films taught us this.

This step cannot render, so:
- **On the concept step,** when an idea hangs on a heavy look (many blurred layers, depth, thousands
  of parts), draw its heaviest second as an extra page, `sketches/look-<name>/<format>.html`, 5 s in
  the film's size, and render it. `sketch.json` says in `seconds` how long it took: seconds ÷ 5 ×
  the film's length = one format of the film.
- **Otherwise it is not measured yet.** Say so to the owner in these words with the look, and do it
  first on the styleframes step (`fv-styleframes` 5), before all stills are painted.
- For 20 minutes, 40 s at 30 frames a second leave 1 s for each frame; two formats, half of that.
- Too slow: draw fewer moments of blur, one texture instead of five layers, or paint what stands
  still once. Do not ask the owner to wait.

## Write `film.json`

Change only these fields:

- `world.tokens`: the stylesheet's palette and type, as flat name and string pairs;
- `formats.<id>.floors` of the existing formats: `textPx`, `labelCapPx` and, when code is shown,
  `codePx`. Never below a 40 px cap height on a 1080 px short side.

Write only `fonts/` and the step's `expects` files.
