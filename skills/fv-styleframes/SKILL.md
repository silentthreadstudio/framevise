---
name: fv-styleframes
description: Makes a framevise film's styleframes, one still per key moment in each format, rendered from the film's own compositions, looked at and fixed before the owner sees them. Use on the styleframes step, or when the owner sends notes on the stills. Not for the look, the script or animation.
license: Apache-2.0
metadata:
  version: 0.1.0
---

# Styleframes

A still is one frame of the film as it will look. The owner judges the whole film from these few
pictures, so a placeholder, a diagram of the idea or a mock-up is a failed step.

On this step you write `styleframes/plan.json`, the compositions, and in `film.json` the window
lengths, the composition roots and any format you add. This holds even if your role is described as
writing only the look. Do not change the approved sentence, bar, medium, limits or look. If one of
them must change, say which and why, and stop.

Read `stylesheet.md`, the picked option in `concept.json` (its `carrier`, `bar`, `medium`, `limits`
and `drivenBy`), the research, and `film.json`. If `styleframes/plan.json` is already there, you are
reworking: read the owner's notes and keep what they did not fault.

## 1. Pick the moments

Pick 3 to 5 moments that carry the film:

- the opening frame, the one that stops a thumb;
- the hardest one to draw: the densest, the most technical, or the one the bar is hardest to reach
  on. Never leave it for later;
- the turn or payoff, where the viewer gets what they came for;
- one more only if it looks clearly different from the others.

Bad: three title cards, the same layout three times, or only the easy moments.

## 2. Pick the formats

Use the formats in `film.json`. Add one only when the idea, the concept or the owner asks for it: a
`formats.<id>` entry (`16x9`, `9x16` or `1x1`) with its own `w`, `h`, `safe` boxes and `floors`, and
its own file in `composition.roots`.

Design each format on its own: move, resize and re-stage the subject for its shape. Never crop or
scale one into another. A wide frame with a tall layout floating in the middle is a failed still.

## 3. Write the plan

`styleframes/plan.json`:

```json
{ "moments": [{ "id": "hook", "beat": "film", "t": 0.5, "why": "the first frame" }] }
```

- `id`: lowercase words joined by `-`, each once. It names the folder of the still.
- `beat`: a window id in `film.json` `composition.windows` (or a beat id when the film has `beats`).
- `t`: seconds from the start of that window, less than its length.
- `why`: one line.

A new film has one window, `film`, 1 second long. Raise its `to` so every moment fits, and give
each moment its own second (`t` 0.5, 1.5, 2.5).

## 4. Write the compositions

One HTML file per format, at the path in `composition.roots`. Each element is shown by time, so no
script is needed:

```html
<!doctype html>
<html lang="en">
  <body style="margin: 0">
    <div id="root" data-composition-id="main" data-no-timeline data-start="0" data-duration="2"
         data-width="1080" data-height="1920" style="position: relative; width: 1080px;
         height: 1920px; overflow: hidden; background: #101418">
      <section class="clip" data-start="0" data-duration="1" data-track-index="0"
               style="position: absolute; inset: 0"><!-- moment 1 --></section>
      <section class="clip" data-start="1" data-duration="1" data-track-index="0"
               style="position: absolute; inset: 0"><!-- moment 2 --></section>
    </div>
  </body>
</html>
```

`data-width` and `data-height` are the format's `w` and `h`; `data-duration` is the window's length.

- Draw the real subject: the real data, code, screen or place the research and `drivenBy` name.
  Never invent a number, a quote or an interface.
- Use the stylesheet's colours and type. Keep every file it needs (fonts, pictures) inside the film
  folder, by relative path. Nothing from the network, no randomness, no clock.
- The subject fills the frame. Keep text inside `safe.title` and out of `safe.captions`.
- Every line of text, the smallest label included, needs capitals at least as tall as the format's
  `floors`. A font size of 1.5 times the floor does it for most faces.
- Nothing wraps or shrinks SVG text for you. At that size, check each line fits the width.

## 5. Render

`{{profile.cli.name}} render styleframes --json` renders every moment in every format.

- `pending`: run the same command again until it is not.
- `failed` (exit 4): read each miss. It names the moment, the format and why. Fix the composition,
  not the floor, then render again. A frame that is all black or all white also fails.
- Exit 3: the step does not allow it now. Read the `hint`.

## 6. Look at every still

Open each `styleframes/<moment>/<format>.png` as a picture and really look. A render that says
`done` only means the text is big enough. Ask of each one:

- Is the subject obvious in one second, at phone size? Is it the biggest thing in the frame?
- Is anything clipped, overlapping, off its line, cramped, or touching an edge?
- Is there a large empty area nobody designed, or a small cluster in the middle?
- Does every label read against what is behind it?
- Is it `stylesheet.md`'s look, or default fonts and boxes with arrows?
- Would it stand beside the `bar` reference? Name the weakest thing and why.

Then put them side by side: one world, clearly different moments, each format designed for itself.
To check small sizes or make a contact sheet, write the copies outside the film folder.

Fix what is weak, render again and look again. Plan at least one round of fixes. Stop when you can
name nothing you would be embarrassed to show; say what is still weak rather than hide it.

## 7. Submit

Submit refuses a still that failed, was never made or no longer matches the film. **Any** edit in
the film folder after a render makes every still out of date, in every format. So finish all edits,
run `render styleframes` once more without `--format`, look, and touch nothing else.

If you removed or renamed a moment or a format, delete its old still; the miss names the file.

The main session then runs `{{profile.cli.name}} submit <step> --json`. After it, renders are
refused until the owner decides, so submit only the final set. If you were delegated this step, do
not submit: return the moments, the formats, the still paths and what is still weak.
