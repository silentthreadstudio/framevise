---
name: fv-styleframes
description: Makes a framevise film's styleframes, one still per key moment in each format, rendered from the film's own compositions, looked at and fixed before the owner sees them. Use on the styleframes step, or when the owner sends notes on the stills. Not for the look, the script or animation.
license: Apache-2.0
metadata:
  version: 0.1.0
---

# Styleframes

A still is one frame of the film as it will look. The owner judges the whole film from these, so a
placeholder or a mock-up is a failed step.

On this step you write `styleframes/plan.json`, the compositions, and in `film.json` the window
lengths, composition roots and any format you add. Do not change the approved sentence, bar, medium,
limits or look. If one must change, say which and why, and stop.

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

## 2. Pick the formats

Use the formats in `film.json`. Add one only when the idea, the concept or the owner asks for it: a
`formats.<id>` entry (`16x9`, `9x16` or `1x1`) with its own `w`, `h`, `safe` boxes and `floors`, and
its own file in `composition.roots`.

Design each format on its own: move, resize and re-stage the subject for its shape. Never crop or
scale one into another.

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

One HTML file per format, at its `composition.roots` path. Elements show by time, with no script:

```html
<!doctype html>
<html lang="en">
  <body style="margin: 0">
    <div id="root" data-composition-id="main" data-no-timeline data-start="0" data-duration="2"
         data-width="1080" data-height="1920" style="position: relative; width: 1080px;
         height: 1920px; overflow: hidden; background: #101418">
      <section class="clip" data-start="0" data-duration="1" data-track-index="0"
               style="position: absolute; inset: 0"><!-- one per moment --></section>
    </div>
  </body>
</html>
```

`data-width` and `data-height` are the format's `w` and `h`; the root's `data-duration` is the
window's length. If a script writes the compositions, keep it in the film folder.

- Draw the real subject: the real data, code, screen or place the research and `drivenBy` name.
  Never invent a number, a quote or an interface.
- Use the stylesheet's colours and type. Keep every file it needs (fonts, pictures) inside the film
  folder, by relative path. Nothing from the network, no randomness, no clock.
- The subject fills the frame. Data too fine to read on a phone is shown in part and larger (fewer
  rows, a crop off the frame), never shrunk into texture.
- Keep text inside `safe.title` and out of `safe.captions`.
- Every line of text, the smallest label included, needs capitals at least as tall as the format's
  `floors`: a font size of about 1.5 times the floor. SVG text does not wrap; check each line fits.

## 5. Render

`{{profile.cli.name}} render styleframes --json` renders every moment in every format.

- `pending`: run the same command again until it is not.
- `failed` (exit 4): read each miss. It names the moment, the format and why. Fix the composition,
  not the floor, then render again. A frame that is all black or all white also fails.
- A miss that points at texture, not words: report it; do not spoil the picture to pass.
- Exit 3: the step does not allow it now. Read the `hint`.

## 6. Look at every still

Open each `styleframes/<moment>/<format>.png` itself, one at a time. A render that says `done` only
means the text is big enough. Ask of each one:

- Is the subject obvious in one second, at phone size? Is it the biggest thing in the frame?
- Cover the words. Is it still a picture of this subject, or a plain shape under a headline?
- Does it show what the words say? Can the viewer see a number it names, or see it is a detail?
- Is anything clipped, overlapping, cramped, unreadable, or left empty by accident?
- Is it `stylesheet.md`'s look, and would it stand beside the `bar` reference?

Then compare them: one world, clearly different moments, each format designed for itself. Write any
resized copy outside the film folder.

**A still you would call weak is not finished**, nor is one that breaks the stylesheet's "Not
this". Fix the weakest first, by changing the picture, not its spacing. If two tries do not save it,
re-stage it or pick another moment. Report a weakness only when fixing it needs an approved thing to
change, and name that thing.

## 7. Submit

Submit refuses a still that failed, was never made or no longer matches the film. **Any** edit in
the film folder after a render makes every still out of date, in every format. So finish all edits,
run `render styleframes` once more without `--format`, open each still, and touch nothing else.

If you removed or renamed a moment or a format, delete its old still; the miss names the file.

The main session then runs `{{profile.cli.name}} submit <step> --json`. After it, renders are
refused until the owner decides, so submit only the final set. If you were delegated this step, do
not submit: return each still's path with one line, written after opening that file from the last
render: what the eye lands on first, and its weakest part.
