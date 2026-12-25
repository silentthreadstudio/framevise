---
name: fv-styleframes
description: Makes a framevise film's styleframes, one finished still per key moment in each format, painted over the approved grey film's own frames, timed, looked at and fixed before the owner sees them. Use on the styleframes step, or when the owner sends notes on the stills. Not for the look, the script or animation.
license: Apache-2.0
metadata:
  version: 0.2.0
---

# Styleframes

A still is one frame of the film as it will look. The owner judges the whole film from these, so a
placeholder or a mock-up is a failed step.

On this step you write `styleframes/plan.json` and the paint: each scene's `look/`. The grey film is
approved: its pages, `move.js`, boxes, times and words are locked. The approved sentence, bar,
medium, limits and look are too. If one must change, say which and why, and stop.

Read `stylesheet.md`, the picked option in `concept.json` (its `carrier`, `bar`, `medium`, `limits`
and `drivenBy`), the research, and `film.json`. If `styleframes/plan.json` is already there, you are
reworking: read the owner's notes and keep what they did not fault.

## 1. Pick the moments

Pick 3 to 5 moments that carry the film:

- the opening frame, the one that stops a thumb;
- the one with the look's hardest thing to draw;
- the turn or payoff the viewer came for;
- one more only if it looks clearly different.

## 2. The formats

Use the formats in `film.json`. Another one needs grey pages of its own first: if the owner asks for
it, return that as a question. Paint each format for its own shape. Never crop or scale one into
another.

## 3. Write the plan

`styleframes/plan.json`:

```json
{ "moments": [{ "id": "hook", "beat": "hook", "t": 0.5, "why": "the first frame" }] }
```

- `id`: lowercase words joined by `-`, each once. It names the folder of the still.
- `beat`: a scene's id in `film.json` `beats`.
- `t`: seconds from the start of that scene, less than its length.
- `why`: one line.

## 4. Paint the look

Paint on the grey film's own frame, in each scene's `look/look.css` and `look/look.js`, as
`fv-beat`, "Put the look on", says: `look.css` never places or sizes a box, `look.js` draws inside
the boxes for the time `t`, and a page reads only its own folder, so copy each font and picture into
`look/`. In what order to add light, shadow, material and accent: `fv-light`. An older film with one
`composition` has a page for each format instead, and its window must be long enough for every
moment.

- Draw the real subject: the real data, code, screen or place the research and `drivenBy` name.
  Never invent a number or a quote. A drawn screen: `fv-frame`, interfaces.
- Use the stylesheet's colours and fonts. Nothing from the network, no randomness, no clock.
- In each format, give the subject the view and share the look gives it. Data too fine to read on a
  phone is shown in part and larger (fewer rows, a crop off the frame), never shrunk into texture.
- Only captions go in `safe.captions`; all other text stays inside `safe.title`, outside that box.
- Every line of text, the smallest label included, needs capitals at least as tall as the format's
  `floors`: a font size of about 1.5 times the floor. SVG text does not wrap; check each line fits.

## 5. Render

**Time it first,** if the look was not measured (`fv-look`, "Time it"): paint the heaviest moment,
put three neighbouring times of it in the plan, and time the render from the first call to `done`.
Seconds for one still, times all the film's frames, is on the high side: a still also starts the
renderer. Over 20 minutes for 30 to 45 s, measure one whole second at the beat step or make the look
lighter, and tell the owner before they fall in love with it.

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
- Not a way past a miss. Make it as small as the screen it covers, and say in `glance` what is
  there.
- The owner is shown each area and your reason before he approves the stills, the hardest scene and
  the film, and is warned when they leave much out.

## 6. Look at every still

Open each `styleframes/<moment>/<format>.png` itself, one at a time. A render that says `done` only
means the text is big enough. Ask of each one:

- Is the subject the first thing seen, in one second, at phone size?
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
pick another moment. Report a weakness only when fixing it needs an approved thing to change, and
name that thing.

## 7. Submit

Submit refuses a still that failed, was never made or no longer matches the film. An edit in a
scene's folder, or in `film.json`, after a render makes stills out of date. So finish all edits, run
`render styleframes` once more without `--format`, open each still, and touch nothing else.

If you removed or renamed a moment or a format, delete its old still; the miss names the file.

The main session runs `{{profile.cli.name}} submit <step> --json`; renders are then refused until
the owner decides. If you were delegated this step, do not submit: return each still's path with one
line, written after opening that file from the last render: what the eye lands on first, and its
weakest part. If that part fails a question in section 6, fix it first.
