---
name: fv-connect
description: Joins the parts of a framevise film so that something on screen becomes part of what comes next, matched in place, size, direction and speed. Carries ready pages to copy, for a round thing that is the window to the next place, a thing that leaves its picture or app, one that changes part by part or by outline, splits, merges, opens, unrolls or travels, and a whole hand-over. Use once the beats exist, when planning which thing becomes which, when writing a join, or when a film feels like pages replacing each other. Not for lines and drawn pictures (fv-shapes), for movement inside a scene or for camera moves.
license: Apache-2.0
metadata:
  version: 0.5.0
---

# Let one thing become the next

In a connected film the next picture is born from this one, so the viewer never starts again. Nobody
should notice a trick.

## Ask this first

**What is already in the picture that can be the next thing?** List every round thing, line, edge,
light and empty place in this scene and in the next. A pair that shares a form *and* a reason is your
join: a drop of milk in black coffee is a moon in the night. Only when there is no pair, change a shape.

## Three lines for each join, before any code

```
<thing> becomes <thing>, because <cause>
1 parts: <part> becomes <part>, … ; what leaves, and how; what stays empty behind it
2 stays: what keeps its place, size or speed
3 first still frame: what makes the new thing readable at once
```

*Comb becomes fence, because it is pressed into the ground. 1: spine becomes rail, teeth become
pickets; nothing leaves. 2: the spine's height, and the drift. 3: grass at its foot, a gate left open.*

**Test the cause.** The viewer must see it happen *before* the change: a press, a fall, a pull, a
gust. Take it away in your mind: if the change could still happen, it is an effect. "Because the next
part begins" fails. Find another cause, or cut plainly.

## Measure the target, never place it by eye

1. Draw the **next** scene first, in its first moment. Ask it: where is the thing, and how large?
2. Move from the old numbers to those. Size goes in ratios. The place is reached at about 80 % of the
   move, before the size, so that nothing slides at the end.
3. On the last frame the two are one picture. Swap in one frame, with no fade.

```js
const now = { x: 566, y: 986, r: 29 }, next = { x: 560, y: 545, r: 170 };   // asked, not guessed
const K = next.r / now.r;                                                    // how much closer
const at = (t, from, to) => {
  const u = fvMotion.travel(t, from, to), way = fvMotion.travel(t, from, from + 0.8 * (to - from));
  return { x: fvMotion.mix(now.x, next.x, way), y: fvMotion.mix(now.y, next.y, way), k: K ** u };
};
```

Draw the old scene `k` times as large round `now`, the new one `k / K` times round `next`, both at
`at(…)`: see `examples/window`. For a fall, measure how long it takes to the landing: `examples/leave`.

## You want this, open that

Take the simplest that tells it, from the top. Open that one reference only.

| You want | Open | Copy from `examples/` |
|---|---|---|
| nothing to change shape: all else leaves, one form stays | [hand-over](references/hand-over.md) | none is needed |
| a round thing to be the window to the next place | [window](references/window.md) | `window` |
| a thing to leave its picture, card or app, and go on | [leave](references/leave.md) | `leave` |
| a small thing to open into the next place | [unfold](references/unfold.md) | `open` |
| a ring to become a line, a line a ring | [unfold](references/unfold.md) | `unroll` |
| a thing to carry the eye along a way | [path](references/path.md) | `path` |
| a thing made of parts to become another | [parts](references/parts.md) | `parts` |
| one solid shape to become one that is like it | [outline](references/outline.md) | `outline` |
| one to become many, or many one | [split and merge](references/split-merge.md) | `split` |
| three things in a row by one cause; the plan of a film's joins | [hand-over](references/hand-over.md) | `gust` |

## Copy, run, change

You must copy. A film drawn from nothing with these pages open was rejected as faked.

1. **Copy the whole folder** into your film: `cp -R <this skill>/examples/window beats/window`
2. **Name it in `film.json`** with the seconds that the reference gives:
   `{ "id": "window", "dur": 5, "dir": "beats/window" }`. Then `framevise cues build` and
   `framevise render window`.
3. **Look at the frames before you change anything,** beside "The strip, in words". Yours must not
   look worse.
4. **Change the marked places in `move.js`, one at a time,** and look after each: `1 SHAPE`, `2 PATH`,
   `3 TIMES`. Colours are in `look/look.css`, by each part's name, light and shadow in `look/look.js`:
   both may change after the grey film, `move.js` may not.

For another name change the folder, `beat.json` (twice) and `film.json`. For another length change
`dur` and `data-duration` together. To watch a page alone, open `9x16.html#play` in a browser.

## Rules

1. **Something must survive every change:** an object, an outline, a line. Without it each scene has
   to win the viewer again. How often is the user's taste; a cut must then mean something.
2. **Place, size, direction and speed must match on both sides.** The eye must not search. A sudden
   stop shows the seam.
3. **Parts become parts, by their role,** and in the same number. What hangs becomes what hangs. The
   stripes of a shop awning became a bridge's cables, its scallops the arches. A blend of two unlike
   outlines is a blob.
4. **Hold the old thing large and at rest before it changes,** 0.5 to 0.7 s. If nobody knew it,
   nothing was changed.
5. **The place it left must stay empty.** A slot in the card, a bare shape in the picture. The hole
   proves that this is the same thing and not a copy.
6. **One weak join spoils its neighbours.** Cut it; do not keep it for the count.
7. **Take the right time.** 0.7 to 1 s is good for a join; 2 to 4 s only when the whole view turns.
   A slower one is a drift about nothing.
8. **What happens must change the thing.** It is bent, split, lit, emptied, carried off. If it leaves
   a scene as it came, that scene was a visit, and the thing a pointer.
9. **Try: one shape carries the whole film,** with no cut and no fade. It must be a shape that the
   subject truly has. How to write the chain: [hand-over](references/hand-over.md).

**The new thing must be right from its first frame:** it may be unfinished, never crushed or half
shut. The next place is alive before we come in: its smoke already rises.

**Joined does not mean never still.** A thing that dances all the time has no reason. It rests; then
comes a cause; then it goes.

**What code cannot do here.** Drawn bodies, faces and hands slide and stare. Show what they did (a
print, a moving door), or use a picture or footage. If the film stands on a body or a new material,
test that one, moving, before any stills of the look.

## How to see that it went wrong

Work in the loop of `fv-eye`, `references/loop.md`: at least three turns, a strip in each. Then:

- **A strip of 8 to 12 frames across the join.** Cover all but one: can you name the thing? If
  neither can be known, it is a blob. Two half-transparent pictures are a fade.
- **Measure place, size and speed** in the last frame before and the first after. A speed that is
  zero for one frame is the seam.
- **Point at the centre of attention in both frames.** If your finger moves, the eye must search.
- **Look at the whole film after every change.** A good piece is not a good film.

**Tell the user:** "Place, size and speed agree across the join. Does your eye stay on it, or did
you notice a trick?" Show two versions of one join, not of the film.

**The scripts.** `scripts/` holds the functions that the examples carry, for a page that you already
have. Time goes in, a drawing comes out: never add up from frame to frame, never use `Math.random`,
set every attribute on every frame. `motion.js` holds all easing; poses and a clock that waits are in
`keys.js` of `fv-motion`. Write no second set.
