---
name: fv-beat-plan
description: Writes a framevise film's script and beat plan and makes its grey film, the whole film in moving grey boxes at final timing, for the owner to watch before any look. Use on the script step, or when the owner sends notes on the grey film. Not for the look, the stills or a finished scene.
license: Apache-2.0
metadata:
  version: 0.1.0
---

# The script step: plan the scenes, make the grey film

The owner watches the whole film in grey boxes and approves its movement, timing and words. The look
goes on top later and must move nothing. A scene is a `beat` in the files.

Read `concept.json` (the picked option), the research, `film.json`, and any notes. Do the sections in
order.

## 1. The words

Write `script.md`: the narration, short lines, one idea at a time, the user's words. Every number in
it and in `world.text` needs a fact in `research/facts.json`, or submit refuses it.

## 2. The plan

End `script.md` with this, one line per scene:

```
## Plan
- hook · leads: the beat itself · stays: the dough · change: it spills over the tin, near the middle · until then: it climbs · next: carried
- answer · leads: the beat itself · stays: the dough · change: the loaf domes up, near the end · until then: gas rises and stays under its top · next: end
Riskiest: the join hook into answer: the dough must not jump.
Rests: the end of answer, so the last line can be read.
Glance: none.
```

- **No digits in these lines** (each would need a fact): name scenes with words.
- `leads` is what sets the scene's timing: `a word`, `a bar`, `an event in a recording or clip`, or
  `the beat itself`.
- `change` is the one thing the viewer waits for in this scene, and when it comes, in words: early,
  near the middle, near the end. `until then` is what visibly moves towards it. A bob, a drift or a
  text appearing is not a change. If you cannot name one, join this scene to the next. A scene quiet
  on purpose writes `change: none, quiet because …`. Nothing moves only to fill time.
- `stays` is what stays on screen. `next` is `carried`, `end`, or why it cuts.
- `Riskiest` is one scene or one join, and why it could fail.
- `Rests` names every place the picture holds still, the ending included, or `none`.
- `Glance` names each text shown but not meant to be read, and why, or `none`.

## 3. The scenes

Open [the whole example](references/example.md) before writing your first scene, and copy its shape.

In `film.json`, take out `composition` and put `beats`, in film order, at their final lengths. Add a
format only if the owner asks: each needs its own page. For each scene:

- `id` a word, `dur` in seconds, `dir` `beats/<id>`.
- Into the next scene, say one of two things. `carries` on this scene:
  `[{"element": "dough", "how": "…"}]`, a box with that `id` or `data-k` on both pages. Or on the next
  scene `"transitionIn": {"kind": "hard-cut", "reason": "…"}`.
- `techniques`: `[{"id": "carry-the-element", "why": "…"}]`, two at most, or leave it out. Choose with
  `fv-techniques`.
- In `world.text`, every word on screen, the labels on boxes included.

Then in `film.json`, when the film needs them:

- `intendedStill`: `[{"from", "to", "reason"}]`, film seconds, for each rest longer than 1 s. Set it
  again after `move.js` is written (section 6, step 4).
- `intendedBlack`: `[{"from", "to"}]`, film seconds, where the picture is meant to be black, such as a
  build from darkness. Declare it now, not after a render fails.

`beats/<id>/beat.json`:

- `cues`: each moment the movement needs, as `{"t": seconds}` in the scene, or a mark such as
  `{"mark": "voice:w3.start"}`. Times are written here only: `move.js` reads them from `times.js`.
- `text`: every showing of every word, `{"id", "on", "off"}`, `id` a `world.text` key. A text needs
  0.3 s a word plus 0.5 s. `"glance": "why"` is for rhythm and texture only, never a way past a text
  the viewer needs: give that one more time, or fewer words.
- `triggers` `{}`, `sfx` `[]`, `roots`: one page per format.

## 4. Grey

Read the three basics in `fv-techniques` first. The picture shows the change before the words explain
it. A text arrives from the thing it names, or on its cue with a short move; it does not just switch
on, unless you mean a cut.

A scene's folder:

| File | Holds |
|---|---|
| `<format>.html` | one box for each main thing, with `id`, `data-k` and its place and size in `style` |
| `move.js` | where each box is at time `t`. All movement is here |
| `times.js` | written by `{{profile.cli.name}} cues build`. Never write it |
| `look/look.css` | paint: colours, type, borders. Nothing in it places, sizes or moves a box |
| `look/look.js` | empty for grey: the look draws inside the boxes there |

Write each file yourself: no script that generates them.

- The grey set, and no other: background `#16181d`; greys `#3a3f47`, `#8b929c`, `#eceef1` (text);
  one accent `#e8a33d`; `Helvetica, Arial, sans-serif`.
- Text: a font size at least 1.5 times the format's `floors.textPx` in `film.json`.
- The background goes on `#root`. A `body` background is not drawn.
- A thing hard to draw is a box with its name, at its real size.
- Draw what changes **large**. A half second counts as still unless about 150 by 150 px of the picture
  changes in it: thin lines, small dots and arriving words do not reach that.
- A join: the last frame of one scene and the first of the next have the box at the same place and
  size.
- `move.js` uses `t` alone: no clock, no `Math.random()`, no CSS animation, no timer.
- A page reads only its own folder. A file outside it is left out without failing the render.

**To show an earlier scene again** (a rewind): make its video (`render hook`, `assemble --beat hook`),
then **copy**
`beats/hook/renders/hook-9x16.mp4` into this scene's folder and draw it with
`<video class="clip" id="again" src="hook-9x16.mp4" data-start="0" data-duration="2" data-track-index="1" muted>`.
Copy it again whenever that scene changes: nothing warns you.

## 5. Sound

- No command here makes or adds a voice or a sound: use what `film.json` `sources` and
  `manifest.jsonl` hold, and never invent an asset id.
- A stand-in voice (free local, or the owner's rough take): say so at the gate and offer the real
  takes before the owner approves.
- With no voice, the scenes time themselves. Tell the owner the grey film is silent.

## 6. Make it, look at it, submit

Each command with `--json`. Fix a failure before the next one.

1. `{{profile.cli.name}} cues build`: writes `times.js`. Run it again after any time changes.
2. `{{profile.cli.name}} check continuity`, then `{{profile.cli.name}} check reading-time`.
3. `{{profile.cli.name}} render all`, again while `pending`.
4. Time the rests from `move.js` as you wrote it. A move that slows into place looks still before it
   ends: start `from` about 0.8 s before the last move's end. A pause between two moves stays under
   0.5 s, or gets its own `intendedStill`.
5. `{{profile.cli.name}} mix` when the film has sound, then `{{profile.cli.name}} assemble`: the video is in
   `film/animatic/`.
6. Look at the frames in `.fv/frames/<scene>/<format>.noindex/`: first, middle and last of each
   scene. Is every word inside the frame, does the change show, does the join hold?
7. `{{profile.cli.name}} submit script`, then `{{profile.cli.name}} gate open script`: the step's name, not
   the gate's. Change nothing in `film/animatic/` by hand.

## Notes from the owner

Change what the notes name and keep the rest. **A scene sent back a second time:** before tuning it
again, offer the owner two new ideas of what the scene is, one line each. Tune instead if the owner
asks for that.
