---
name: fv-beat-plan
description: Makes a framevise film's animatic on the script step - the words, the plan of the scenes, then the whole film in the storyboard's own flat shapes, moving as they will move, at final timing and with basic sound, polished once before the user sees it. Use on the script step, or when the user sends notes on the animatic. Not for the story, the look, the stills or a finished scene.
license: Apache-2.0
metadata:
  version: 0.3.0
---

# The animatic

The whole film, moving, before it has a look: the storyboard's flat shapes, the real times, the words, basic sound.
The user says yes to **movement, timing and words**, and the engine locks them. So nothing here is a stand-in: a shape
has its real outline and size, and moves as it will move in the film.

Read `concepts.md` (the story they said yes to), the storyboard's page, the research, any notes. This step gives the
story its seconds (`fv-plot`, "The seconds"), joins (`fv-connect`) and movement (`fv-motion`). A scene is a `beat` in the
files.

**Copy first.** `examples/mitten` is a small animatic of two scenes, made from the storyboard of `fv-concept`:

- `cp -R <this skill>/examples/mitten/beats .`
- In `film.json` take out `composition` and put in the three fields of `film-fields.json`.
- `{{profile.cli.name}} asset add --synth knock`, the same with `tick`; then section 5, commands 1 to 4.

Look at it moving. Then change it into your film: `world.js` holds your storyboard's things and the one camera.

## 1. The words

`script.md`: what is spoken, or shown when nobody speaks. Short lines; never what the picture already shows. Every
number in it and in `world.text` needs a fact in `research/facts.json`; no proof, no number.

## 2. The plan

One continuous shot is **one scene**, however long; then each place in it gets its own line. (The example has two scenes, to
show a join across two pages.) End `script.md` with this:

```
## Plan
- winter · view: wide, then closer · leads: the beat itself · change: it shivers, near the middle · until then: snow buries it
- tenant · view: close · leads: the beat itself · change: a bird looks out, near the middle · until then: we come closer
Joins:
- winter to tenant · stays: the mitten · cause: it shivered, so we go and look · join: hand-over, nothing changes shape
Riskiest: the join winter to tenant: the camera must not jump.
Biggest: tenant, because the mitten fills the frame.
Rests: the end of tenant, so the last line can be read.
Glance: none.
```

**`Joins` is the part users love most: one thing becomes the next.** Must: one line for every change of scene or place,
also inside one long scene.

- `stays`: the thing that is in every picture of the change. Look at what is already there: a round thing, a line, a light.
- `cause`: what we see before it, and what makes it happen. "Then we are at the shop" is no cause.
- `join`: the row of `fv-connect` that makes it. Copy its example.
- **A cut needs its reason:** `join: cut, because …`. A jump in time, a contrast, a punch line. "A new scene" or "easier" is
  none. More cuts than carried joins? Look for the thing again at each cut.
- **Must: a film of 20 s or more without one carried join is not shown.** Go back to this list. Nothing can stay? Then the
  story needs a thing that goes through it: `fv-plot`.

The rest of the plan:

- **No digits in it:** each would need a fact. Say "early", "near the end".
- `leads`: `a word`, `a bar`, `an event in a recording or clip` or `the beat itself`.
- `change`: the one thing that we wait for in this scene; `until then`: what visibly moves towards it. A bob, a
  drift or an arriving text is no change. None? Join the scene to the next. One scene may be quiet on purpose, never
  the first: `change: none, quiet because …`.
- `Riskiest`: the 3 to 10 s or the join that could fail; in a long scene say where. It will be the motion test. `Glance`:
  text that nobody has to read, and why.

## 3. The scenes

**In `film.json`:** `beats`, in order, each with `id`, `dur` (seconds) and `dir`. Leave `fps` at 30: at 60 a film of
30 s can take over 20 minutes to draw, and the yes locks it.
- Each line of `Joins`: `carries` with an `element` that is an `id` or in `data-k` on both pages; or on the next scene
  `"transitionIn": { "kind": "hard-cut", "reason": "…" }`.
- `techniques`: `[{ "id": "parts", "why": "…" }]`, two at most: the card or example you started from.
- `world.text`: every word shown. `intendedStill`: `[{ "from", "to", "reason" }]` in film seconds for each rest over
  1 s (over 2.5 s without it: refused), `from` about 0.8 s before the last move ends. `intendedBlack`: the same, without a reason.

**In `beats/<id>/beat.json`:** `cues`, each moment that movement or sound needs, `{ "t": seconds }` or a mark such as
`{ "mark": "voice:w3.start" }`: times stand here only, and `move.js` reads them from `times.js`. `text`: when each
word shows, 0.3 s a word and 0.5 s more. `sfx`, `triggers`, and `roots` with a page for each format.

**In the scene's folder:**

| File | Holds |
|---|---|
| `<format>.html` | the page. `data-duration` is the scene's `dur`: change both |
| `move.js` | where each part is at time `t`: all movement, no colour |
| `look/look.css` | colours and type only; it moves nothing |
| `look/look.js` | draws nothing yet |
| `times.js` | written by `cues build`; never by you |

- **Flat and simple:** ground `#ffffff`, shapes `#111111`, one grey `#b4b4b4`, one colour only if the story hangs on it,
  one plain font. No dark set, no box with a name on it, no 3D model painted grey, no light or shadow.
- **Every part has a name** (its class): later only `look/` changes, and what has no name cannot be painted.
- Text at least 1.5 times the format's `floors.textPx` in font size, inside `safe.title`; nothing passes over it. Main
  things above `safe.decorationBelowY`. Compose each format anew, never crop.
- **What changes is large.** Under about 150 by 150 px of change in half a second counts as still.
- **Two scenes, one clock:** what goes through a join is worked out once, in film seconds, and both ask it.
- `t` alone decides: no clock, no `Math.random()`, no CSS animation.
- Thousands of small parts: [the canvas](references/many-parts.md). An earlier scene again: [the
  rewind](references/rewind.md). Real footage goes into the scene's folder.

**A long or a 3D film** is a whole animatic too: [how](references/long-or-3d.md).

## 4. Sound

A sound on every contact, and the silences. What and why: `fv-sound`; files and voice:
[sound files](references/sound-files.md).

## 5. Make it

Each with `--json`; mend a failure before the next one; again while `pending`.

1. `{{profile.cli.name}} cues build`: again after every change of a time.
2. `{{profile.cli.name}} check continuity`, `{{profile.cli.name}} check reading-time`.
3. `{{profile.cli.name}} render all`.
4. `{{profile.cli.name}} mix`, then `{{profile.cli.name}} assemble`: the video is in `film/animatic/`.
5. **Look:** one frame a second, strips of 8 to 12 neighbours at each join and landing (`fv-eye`). Is a face, a hand or
   a word cut off at an edge? Mend it now: after the yes nothing may be moved for it. A stranger looks (`fv-viewer`).

## 6. One polish round, then show it

Never show the first try: rounds 0 and 1 of the animatic, as `fv-eye` says. A stranger scores its `transitions`: a cut
that only replaces a picture costs there.

`{{profile.cli.name}} submit script`, then `{{profile.cli.name}} gate open script`. The message: the sample in `fv-directing`.

**Notes** change only their seconds. **The story leaves them cold:** back to the storyboard (`fv-directing`), no polishing.
