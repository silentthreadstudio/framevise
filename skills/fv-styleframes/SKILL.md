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
- the one with the look's hardest thing to draw;
- the turn or payoff the viewer came for;
- one more only if it looks clearly different.

## 2. Pick the formats

Use the formats in `film.json`. Add one only when the idea, the concept or the owner asks for it: a
`formats.<id>` entry (`16x9`, `9x16`, `1x1` or `4x5`) with its own `w`, `h`, `safe` boxes and `floors`, and
its own file in `composition.roots`.

Move, resize and re-stage the subject for each format's shape. Never crop or scale one into another.
For `4x5` (1080x1350, a feed post) compose for its own frame: it is wider than a short and taller than
a square, so it is not a 9:16 with the ends cut off or a 1:1 with more margin.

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
- Use the stylesheet's colours and the fonts in `fonts/`. Keep every file inside the film folder, by
  relative path. Nothing from the network, no randomness, no clock.
- In each format, give the subject the view and share the look gives it. Data too fine to read on a
  phone is shown in part and larger (fewer rows, a crop off the frame), never shrunk into texture.
- Only captions go in `safe.captions`; all other text stays inside `safe.title`, outside that box.
- Every line of text, the smallest label included, needs capitals at least as tall as the format's
  `floors`: a font size of about 1.5 times the floor. SVG text does not wrap; check each line fits.

## 5. Render

`{{profile.cli.name}} render styleframes --json` renders every moment in every format.

- `pending`: run the same command again until it is not.
- `failed` (exit 4): read each miss. It names the moment, the format and why. Fix the composition,
  not the floor, then render again.
- A miss that points at texture, not words: report it; do not spoil the picture to pass.
- Exit 3: the step does not allow it now. Read the `hint`.

### A drawn screen whose small text nobody has to read

An app screen or a page of code shown as texture can hold text under the floor. Name that part in
the scene's `beat.json`, in a film with beats:

```json
"glanceAreas": [
  { "box": { "9x16": { "x": 120, "y": 900, "w": 840, "h": 620 } }, "glance": "code in a drawn editor" }
]
```

The box is in each format's own pixels, one per format; `from` and `to` (cue times) limit when.

- **Never put text a viewer must read in one**: not a caption, a label, a number or a name the words
  speak of, or anything the picture's point rests on. Draw that larger.
- Not a way past a miss. Make it as small as the screen it covers, and say in `glance` what is there.
- The owner is shown each area and your reason before he approves the stills, the hardest scene and
  the film, and is warned when they leave much out.

## 6. Look at every still

Open each `styleframes/<moment>/<format>.png` itself, one at a time. A render that says `done` only
means the text is big enough. Ask of each one:

- Is the subject the biggest thing, obvious in one second at phone size?
- Cover the words. Is it still a picture of this subject, or a plain shape under a headline?
- Does it show what the words say? Can the viewer see a number it names, or see it is a detail?
- Is each thing built from the look's parts, or a stand-in icon?
- Does any text cross a line or a shape's edge by accident, or leave `safe.title`? Check in numbers,
  not by eye.
- Is anything clipped, overlapping, cramped, unreadable or left empty by accident?
- Is it the look, and as good as the `bar`?

Then compare them: one world, clearly different moments. Write any resized copy outside the film
folder.

**A still that fails a question above, breaks "Not this" or looks weak is not finished.** Fix the
weakest first, by changing the picture, not its spacing. If two tries do not save it, re-stage it or
pick another moment. Report a weakness only when fixing it needs an approved thing to
change, and name that thing.

## 7. Submit

Submit refuses a still that failed, was never made or no longer matches the film. **Any** edit in
the film folder after a render makes every still out of date, in every format. So finish all edits,
run `render styleframes` once more without `--format`, open each still, and touch nothing else.

If you removed or renamed a moment or a format, delete its old still; the miss names the file.

The main session runs `{{profile.cli.name}} submit <step> --json`; renders are then refused until
the owner decides. If you were delegated this step, do not submit: return each still's path with one
line, written after opening that file from the last render: what the eye lands on first, and its
weakest part. If that part fails a question in section 6, fix it first.
