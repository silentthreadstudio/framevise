---
name: fv-beat-plan
description: Writes a framevise film's script and beat plan and makes its grey film, the whole film in moving grey boxes at final timing, for the owner to watch before any look. Use on the script step, or when the owner sends notes on the grey film. Not for the look, the stills or a finished scene.
license: Apache-2.0
metadata:
  version: 0.1.0
---

# The script step: plan the scenes, make the grey film

The owner approves the grey film's movement, timing and words. The look goes on top later and must
move nothing. A scene is a `beat` in the files.

Read `concept.json` (the picked option), research, `film.json` and notes. Work in order.

## 1. The words

Write `script.md`: the narration, or with no voice the words on screen, short lines, one idea at a
time, the user's words. A headline never says what the picture already shows. Every number in
it and in `world.text` needs a fact in `research/facts.json`, or submit refuses it. No proof: cut the number.

## 2. The plan

End `script.md` with this, one line per scene:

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
- `view`: the framing, such as wide, close or from above.
- `leads` is what sets the scene's timing: `a word`, `a bar`, `an event in a recording or clip`, or
  `the beat itself`.
- `change` is the one thing the viewer waits for in this scene, and when it comes, in words: early,
  near the middle, near the end. `until then` is what visibly moves towards it. A bob, a drift or a
  text appearing is not a change. If you cannot name one, join this scene to the next. In a film
  made of words, the word is the thing: what it does (grows, breaks, turns into the next) is the
  change. At most one scene in a film may be quiet on purpose, never the first: write
  `change: none, quiet because …` and tell the owner at the gate.
- Give the film a shape: each scene differs from the one before in framing or size, and speed where
  it helps. In a carried scene, make the difference after the join.
- `Biggest`: the film's biggest change. It fills the frame, never a short move in a small wide
  shot.
- `stays` is what stays on screen. `next` is `carried`, `end`, or why it cuts.
- `Riskiest` is one scene or one join, and why it could fail.
- `Rests` names every place the picture holds still, the ending included, or `none`.
- `Glance` names each text shown but not meant to be read, and why, or `none`.

## 3. The scenes

Open [the whole example](references/example.md) first and copy its shape.

In `film.json`, take out `composition` and put `beats`, in film order, at their final lengths. Another
format only if the owner asks. For each scene:

- `id` a word, `dur` in seconds (2 frames or longer), `dir` `beats/<id>`.
- Into the next scene, say one of two things. `carries` on this scene:
  `[{"element": "dough", "how": "…"}]`, a box with that `id` or `data-k` on both pages. Or on the next
  scene `"transitionIn": {"kind": "hard-cut", "reason": "…"}`.
- `techniques`: `[{"id": "carry-the-element", "why": "…"}]`, two at most, or leave it out. Choose with
  `fv-techniques`.
- In `world.text`, every word the viewer reads, labels included.

Then in `film.json`, when the film needs them:

- `intendedStill`: `[{"from", "to", "reason"}]`, film seconds, for each rest longer than 1 s. Time
  it from `move.js`: a move that slows into place looks still before it ends, so start `from` about
  0.8 s before the last move's end. A pause between two moves stays under 0.5 s, or gets its own.
- `intendedBlack`: `[{"from", "to"}]`, film seconds, where black is meant, such as a build from
  darkness.

`beats/<id>/beat.json`:

- `cues`: each moment the movement needs, as `{"t": seconds}` in the scene, or a mark such as
  `{"mark": "voice:w3.start"}`. Times are written here only: `move.js` reads them from `times.js`.
- `text`: every showing of every word, `{"id", "on", "off"}`, `id` a `world.text` key. A text needs
  0.3 s a word plus 0.5 s. `"glance": "why"` is for rhythm and texture only, never a way past a text
  the viewer needs: give that one more time, or fewer words.
- `triggers` `{}`, `sfx` effects (section 5) or `[]`, `roots`: one page per format.

## 4. Grey

Read the three basics in `fv-techniques` first.

- The picture shows the change before the words explain it. A soft or physical thing may first
  gather itself, with a short pull the other way or a slowing. The change is the scene's fastest
  move.
- One thing leads at a time: the scene's change lands before anything else starts. A text arrives
  before it or after, from the thing it names or on its cue with a short move; it switches on only if
  you mean a cut.
- Compose each format for its own shape: one main thing, readable on a phone. Words sit in
  `safe.title`, spoken captions in `safe.captions`. In 9x16 use the whole height: words near the
  top, the thing as large as the room under them. What must be seen stays above
  `safe.decorationBelowY` (4x5 has none); the app covers what is below, so draw ground or
  surroundings to the edge. Nothing passes over words, even arriving ones.

A scene's folder:

| File | Holds |
|---|---|
| `<format>.html` | one box for each main thing, with `id`, `data-k` and its place and size in `style` |
| `move.js` | where each box is at time `t`. All movement is here |
| `times.js` | written by `{{profile.cli.name}} cues build`. Never write it |
| `look/look.css` | paint: colours, type, borders. Nothing in it places, sizes or moves a box |
| `look/look.js` | draws inside the boxes; empty when there is no canvas |

Write each file yourself, with no generating script. One continuous shot is one scene, however
long, not several near-copies.

- The grey set, and no other: background `#16181d`; greys `#3a3f47`, `#8b929c`, `#eceef1` (text);
  one accent `#e8a33d`; `Helvetica, Arial, sans-serif`.
- Text, stand-in names too: a font size at least 1.5 times the format's `floors.textPx`.
- The page's `data-duration` is the scene's `dur`: change both.
- The background goes on `#root`. A `body` background is not drawn.
- A thing hard to draw is a box its real size, named by `look.css`
  (`#dough::after { content: "dough"; }`). Never put that name in the page or `world.text`.
- Draw what changes **large**. A half second counts as still unless about 150 by 150 px of the picture
  changes in it: thin lines, a few small dots and arriving words do not reach that.
- A join: a box or part has the same place, size **and speed** on both sides.
- `move.js` uses `t` alone: no clock, no `Math.random()`, no CSS animation, no timer.

### Many small parts (grains, drops, a crowd)

**`move.js` says where each part is; `look/look.js` draws them all, in grey now.** Open [the canvas scene](references/many-parts.md) first.

**To show an earlier scene again**, follow [the rewind](references/rewind.md). **Real footage** goes
into the grey page itself, placed the same way: a page reads only its own folder, so copy it there.

## 5. Sound

- `{{profile.cli.name}} asset add --synth tick|knock|swish --json` makes an effect: a
  `manifest.jsonl` row with `id` `synth-<name>` and capability `sfx`. No command makes a voice.
  Never invent an asset id.
- An effect is one entry in a scene's `sfx`, its `asset` a `manifest.jsonl` row with capability
  `sfx`: `{"id": "rim", "at": {"mark": "beat:hook.cue:over"}, "asset": "<that row's id>",
  "gainDb": -12, "kind": "action", "what": "the dough meets the rim"}`. `kind` is `action` or
  `accent`. With no voice, cue each contact, so its sound lands on it.
- A stand-in voice (free local or the owner's rough take): say so at the gate, and offer real takes
  before approval.
- With a voice, add the take with `{{profile.cli.name}} asset add <file> --id take --capability voice`
  and list it in `film.json`: `"sources": [{"id": "voice", "kind": "voice", "take": "take", "words":
  "timeline/words.json", "aligner": {"model": "<what timed the words>", "stepMs": 20}}]`. That file is
  `[{"id": "w0", "text": "Why", "start": 0.4, "end": 0.7}]` in take seconds, or `[]` if nobody timed
  them; then no cue names a word.
- Give each scene its part of the take in `film.json`,
  `"voice": {"slice": [from, to], "at": 0}`: take seconds, then where it starts in the scene. Cut
  between words, and make `dur` long enough.
- With no sound, tell the owner the grey film is silent.

## 6. Make it, look at it, submit

Each command with `--json`. Fix a failure before the next one.

1. `{{profile.cli.name}} cues build`: writes `times.js`. Run it again after any time changes.
2. `{{profile.cli.name}} check continuity`, then `{{profile.cli.name}} check reading-time`.
3. `{{profile.cli.name}} render all`, again while `pending`.
4. `{{profile.cli.name}} mix` when the film has sound, then `{{profile.cli.name}} assemble`: the video is in
   `film/animatic/`.
5. Look at the frames in `.fv/frames/<scene>/<format>.noindex/`: each scene's first, middle and
   last, and one as each text arrives. Are words inside the frame and uncovered, does the change
   show, does the join hold?
6. `{{profile.cli.name}} submit script`, then `{{profile.cli.name}} gate open script`: the step's name, not
   the gate's. Change nothing in `film/animatic/` by hand.

## Notes from the owner

Change only what the notes name. **A scene sent back a second time:** before tuning, offer two
new ideas of what it is, one line each. Tune if the owner asks.
