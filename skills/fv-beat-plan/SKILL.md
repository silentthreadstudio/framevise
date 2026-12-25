---
name: fv-beat-plan
description: Writes a framevise film's script and beat plan and makes its grey film, the whole film in moving grey boxes at final timing, for the owner to watch before any look. Use on the script step, or when the owner sends notes on the grey film. Not for the look, the stills or a finished scene.
license: Apache-2.0
metadata:
  version: 0.2.0
---

# The script step: plan the scenes, make the grey film

The owner approves the grey film's movement, timing and words. The look goes on top later and must
move nothing. A scene is a `beat` in the files. Read `concepts.md` (the story they said yes to),
`concept.json` (the picked option), research, `film.json` and notes. The story is settled: this step
gives it seconds (`fv-story`), joins (`fv-connect`) and movement. Work in order.

## 1. The words

Write `script.md`: the narration, or with no voice the words on screen, short lines, the user's
words. No word says what the picture already shows; most films need few (`fv-frame`). Every number
in it and in `world.text` needs a fact in `research/facts.json`, or submit refuses it. No proof: cut
the number. The story's table, with its seconds, stays in `concepts.md`, where they need none.

## 2. The plan

A scene is a file, not a beat of the story: one continuous shot is **one scene**, however long, and
may hold all the beats (`fv-connect`, "One film, one clock"). Of such a film the beat step renders
all: paint the moment that `Riskiest` names first, look at it, then the rest. End `script.md` with
this, one line per scene:

```
## Plan
- hook · view: close · leads: the beat itself · stays: the dough · change: it spills over the tin, near the middle · until then: it climbs · next: carried
- answer · view: wide · leads: the beat itself · stays: the dough · change: the loaf domes up, near the end · until then: gas rises and stays under its top · next: end
Riskiest: the join hook into answer: the dough must not jump.
Biggest: hook, because the spill fills the frame.
Rests: the end of answer, so the last line can be read.
Glance: none.
```

- **No digits in these lines** (each would need a fact): name scenes with words.
- `leads` sets the scene's timing: `a word`, `a bar`, `an event in a recording or clip`,
  `the beat itself`.
- `change` is the one thing the viewer waits for in this scene, and when it comes, in words: early,
  near the middle, near the end. `until then` is what visibly moves towards it. A bob, a drift or a
  text appearing is not a change. If you cannot name one, join this scene to the next. In a film
  about words, the word itself may break, grow or turn into something. At most one scene may be
  quiet on purpose, never the first: write `change: none, quiet because …` and tell the owner.
- Each scene differs from the one before in framing or size; in a carried scene, after the join.
- `Biggest`: the film's biggest change. It fills the frame. `next`: `carried`, `end`, or why it
  cuts.
- `Riskiest`: one scene or join, and why it could fail. `Rests`: every place the picture holds
  still, or `none`. `Glance`: each text not meant to be read, and why, or `none`.

## 3. The scenes

Open [the whole example](references/example.md) first and copy its shape.

In `film.json`, take out `composition` and put `beats`, in film order, at their final lengths.
Another format only if the owner asks. For each scene:
- `id` a word, `dur` in seconds (2 frames or longer), `dir` `beats/<id>`.
- Into the next scene, say one of two things. `carries` on this scene:
  `[{"element": "dough", "how": "…"}]`, a box with that `id` or `data-k` on both pages. Or on the
  next scene `"transitionIn": {"kind": "hard-cut", "reason": "…"}`.
- `techniques`: `[{"id": "parts", "why": "…"}]`, two at most: a card of `fv-techniques`, or the
  example of `fv-connect` or `fv-shapes` that you started from. The painter opens what stands there.
- In `world.text`, every word the viewer reads, labels included.

Then in `film.json`, when the film needs them:
- `intendedStill`: `[{"from", "to", "reason"}]`, film seconds, for each rest longer than 1 s. Time
  it from `move.js`: a move that slows into place looks still before it ends, so start `from` about
  0.8 s before the last move's end. A pause between two moves stays under 0.5 s, or gets its own.
- `intendedBlack`: `[{"from", "to"}]`, where black is meant.

`beats/<id>/beat.json`:

- `cues`: each moment the movement needs, as `{"t": seconds}` in the scene, or a mark such as
  `{"mark": "voice:w3.start"}`. Times are written here only: `move.js` reads them from `times.js`.
- `text`: every showing of every word, `{"id", "on", "off"}`, `id` a `world.text` key. A text needs
  0.3 s a word plus 0.5 s. `"glance": "why"` is for rhythm and texture only, never a way past a text
  the viewer needs: give that one more time, or fewer words.
- `triggers` `{}`, `sfx` effects (section 5) or `[]`, `roots`: one page per format.

## 4. Grey

How things move is in `fv-motion`; begin from the nearest working example of `fv-connect` or
`fv-shapes`, run unchanged first. Each drawn scene goes through the working loop of `fv-eye`: at
least three turns.

- The change is seen before any words explain it, and lands before anything else starts.
- Compose each format for its own shape: one main thing, readable on a phone. Words sit in
  `safe.title`, spoken captions in `safe.captions`. In 9x16 use the whole height, the thing as large
  as it can be. Words stand where they belong in the picture, not always at the top. What must be
  seen stays above `safe.decorationBelowY` (4x5 has none); below it, draw ground to the edge.
  Nothing passes over words, even arriving ones.

A scene's folder:

| File | Holds |
|---|---|
| `<format>.html` | one box for each main thing, with `id`, `data-k` and its place and size in `style` |
| `move.js` | where each box is at time `t`. All movement is here |
| `times.js` | written by `{{profile.cli.name}} cues build`. Never write it |
| `look/look.css` | paint: colours, type, borders. Nothing in it places, sizes or moves a box |
| `look/look.js` | draws inside the boxes; in grey it draws nothing |

- Write each file yourself, with no generating script.
- The grey set, and no other, in `look/look.css` (of a copied example too): background `#16181d`; greys `#3a3f47`,
  `#8b929c`, `#eceef1` (text); one accent `#e8a33d`; `Helvetica, Arial, sans-serif`.
- Text, stand-in names too: a font size at least 1.5 times the format's `floors.textPx`.
- The page's `data-duration` is the scene's `dur`: change both. The background goes on `#root`; one
  on `body` is not drawn.
- A thing hard to draw is a box its real size, named by `look.css`
  (`#dough::after { content: "dough"; }`). Never put that name in the page or `world.text`.
- Draw what changes **large**. A half second counts as still unless about 150 by 150 px of the
  picture changes in it: thin lines, a few small dots and arriving words do not reach that.
- A join: a box or part has the same place, size **and speed** on both sides.
- `move.js` uses `t` alone: no clock, no `Math.random()`, no CSS animation, no timer.

**Many small parts** (grains, drops, a crowd): `move.js` says where each part is, `look/look.js`
draws them all. Open [the canvas scene](references/many-parts.md) first. **To show an earlier scene
again**: [the rewind](references/rewind.md), as one simple movement that a stranger understands as
going back. **Real footage** goes into the grey page itself: copy it into the scene's folder.

## 5. Sound

Rough sounds belong in the grey film. What to choose and why: `fv-sound`. Which file, field and
command: [sound files](references/sound-files.md). The voice is the engine's default, made with
`{{profile.cli.name}} job run voice` and no `--voice`; offer no other and ask nothing about it. With
no sound at all, tell the owner that the grey film is silent.

## 6. Make it, look at it, submit

Each command with `--json`. Fix a failure before the next one.

1. `{{profile.cli.name}} cues build`: writes `times.js`. Run it again after any time changes.
2. `{{profile.cli.name}} check continuity`, then `{{profile.cli.name}} check reading-time`.
3. `{{profile.cli.name}} render all`, again while `pending`.
4. `{{profile.cli.name}} mix` when the film has sound, then `{{profile.cli.name}} assemble`: the
   video is in `film/animatic/`.
5. Look at the frames in `.fv/frames/<scene>/<format>.noindex/`: one a second for the whole film,
   and strips of 8 to 12 neighbours at each join, landing and text (`fv-eye`). Are words uncovered,
   does the change show, does the join hold? Then a stranger looks (`fv-viewer`).
6. `{{profile.cli.name}} submit script`, then `{{profile.cli.name}} gate open script`: the step's
   name, not the gate's. Change nothing in `film/animatic/` by hand. Its label is SKETCH
   (`fv-directing`).

## Notes from the owner

Change only what the notes name (`fv-eye`). **Sent back a second time:** before tuning, offer two
new ideas of what the scene is. Tune if the owner asks.
