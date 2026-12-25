---
name: fv-connect
description: Joins the parts of a framevise film so that something on screen becomes part of what comes next, matched in place, size, direction and speed. Carries ready pages to copy, for a thing that changes part by part or by outline, splits, merges, opens, unrolls or travels, and a whole hand-over. Use once the beats exist, when planning which thing becomes which, when writing a join, or when a film feels like pages replacing each other. Not for lines and drawn pictures (fv-shapes), for movement inside a scene or for camera moves.
license: Apache-2.0
metadata:
  version: 0.4.0
---

# Let one thing become the next

Pages replace each other. In a connected film the next part is made of something already there, so
the viewer never starts again.

## Copy, run, change

A film was made with nearly all of these pages open, and still drawn from nothing. It took minutes
and was rejected as faked. Reading is not using. So:

1. **Find one row** in the table below. Open that one reference, not all of them.
2. **Copy the whole folder** it names into your film. Everything the page needs is inside:
   `cp -R <this skill>/examples/parts beats/parts`
3. **Name it in `film.json`,** with the seconds that the reference gives:
   `{ "id": "parts", "dur": 4, "dir": "beats/parts" }`. Then `framevise cues build` and
   `framevise render parts`.
4. **Look at the frames before you change anything** and compare them with "The strip, in words".
   That is your measure: what you make must not look worse.
5. **Change the marked places in `move.js`, one at a time,** and look after each: `1 SHAPE`, then
   `2 PATH`, then `3 TIMES`. `look/look.css` holds one example's
   colours, by each part's name. Take your film's own there, and draw light and shadow in
   `look/look.js`: both may still change after the grey film, `move.js` may not.

For another name change the folder, `beat.json` (twice) and `film.json`. For another length change
`dur` and `data-duration` together. To watch the page alone, open `9x16.html#play` in a browser.

## You want this, open that

Take the simplest that tells it, from the top.

| You want | Open | Copy from `examples/` |
|---|---|---|
| nothing to change shape: all else leaves, one form stays | [hand-over](references/hand-over.md) | none is needed |
| a small thing to open into the next place | [unfold](references/unfold.md) | `open` |
| a ring to become a line, a line a ring | [unfold](references/unfold.md) | `unroll` |
| a thing to carry the eye along a way | [path](references/path.md) | `path` |
| a thing made of parts to become another | [parts](references/parts.md) | `parts` |
| one solid shape to become one that is like it | [outline](references/outline.md) | `outline` |
| one to become many, or many one | [split and merge](references/split-merge.md) | `split` |
| three things in a row, joined by one cause; the plan of a film's joins | [hand-over](references/hand-over.md) | `gust` |

**What code cannot do here.** Bodies, faces, hands and steps: a figure drawn with these tools slides
and stares. Show what it did (a print, a door that moves, a thing that is thrown), or use a picture
or footage. Growth: `stem`, in the skill `fv-shapes`. Two things that are not alike: change the
story. If the film stands on a body or on a new material, test that one, moving, before any stills
of the look. TO TEST.

**Marks.** These rules come from one person's films. CONFIRMED: he said it. PROPOSED: films he
approved do it, and the rule is our reading of why. TO TEST: no approved film proves it. *Craft*:
use it for anyone. *Taste*: offer it, and let the user choose. Advice with no mark is ours and
untested. A number is one case that worked, in a picture 1080 px wide: take the reason, and work out
your own number.

## Rules

1. **Something survives every change.** CONFIRMED, craft. An object, an outline or a line becomes
   part of the next scene. Without it each scene has to win the viewer again. How often you do it is
   *taste*; a cut must then mean something.
2. **Match place, size, direction and speed on both sides.** PROPOSED, craft. The eye must not
   search. A sudden stop shows the seam.
3. **Parts become parts, by their role.** PROPOSED, craft. What hangs becomes what hangs; an edge
   becomes an edge. A blend of two unrelated outlines passes through a blob that is neither. Worked:
   the stripes of a shop awning became a bridge's cables, and its scallops the arches.
4. **Hold the old shape large before it changes.** PROPOSED, craft. If nobody recognised it, nothing
   was transformed. The awning filled the frame 0.7 s before it changed.
5. **The change has a reason in the story.** PROPOSED, craft. Somebody pressed, something fell, a
   line was drawn. Without a cause it is an effect.
6. **One weak join spoils its neighbours.** PROPOSED, craft. Cut it; do not keep it for the count.
7. **Choose: stay or travel.** TO TEST. The object stays in the middle and the world changes: calm.
   The object moves on each time: energy.
8. **What happens must change the thing.** CONFIRMED, craft. It is bent, split, lit, emptied,
   carried off. If it leaves a scene as it came, that scene was a visit. A ball that only passes by
   is a pointer.
9. **One shape can carry the whole film,** each scene growing out of the one before, with no cut and
   no fade. TO TEST as a rule for every film; a wish for some. Then the film is one chain, written
   before anything is drawn: *shape · what it is here · what turns it into the next, and why*. Take
   a shape that the subject truly has, never one that suits any subject. It must be recognised in
   each place in one second, and mean more in the last than in the first. A link that only looks
   alike comes out. Plan and order: [hand-over](references/hand-over.md).

## Three lines for each join, before any code

```
<thing> becomes <thing>, because <cause>
1 parts: <part> becomes <part>, … ; what leaves, and how
2 stays: what keeps its place, size or speed
3 first still frame: what makes the new thing readable at once
```

PROPOSED. Leave out the parts, and you will blend two outlines. Leave out the last line, and the new
thing is a disc that could be anything. *Comb becomes fence, because it is pressed into the ground.
1: spine becomes rail, teeth become pickets; nothing leaves. 2: the spine's height, and the drift.
3: grass at its foot, a gate left open.*

## How to see that it went wrong

First the working loop in `fv-eye`, `references/loop.md`: at least three turns, a strip in each.
Then:

- **A strip of 8 to 12 frames across the join.** Cover all but one: can you name the thing? A middle
  frame in which neither can be recognised is a blob. Two half-transparent pictures are a fade.
- **A good piece is not a good film.** CONFIRMED. Look at the whole after every change.
- **Measure place, size and speed in the last frame before and the first after.** All must continue.
  A speed that falls to zero for one frame is the seam.
- **Point at the centre of attention in both frames.** If your finger has to move, the eye must
  search.

**Tell the user:** "Place, size and speed agree across the join. Does your eye stay on it, or did
you notice a trick?" Show two versions of one join, not of the film.

**The scripts.** `scripts/` holds the source of the functions that the examples carry; take a file
from there only to add it to a page that you already have. The time goes in, a drawing comes out,
nothing is remembered: never add up from frame to frame, never use `Math.random`, and set every
attribute on every frame. `motion.js` holds all easing of the film. Do not write a second set.
