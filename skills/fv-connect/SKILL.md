---
name: fv-connect
description: Joins the parts of a framevise film so that something on screen becomes part of what comes next, matched in place, size, direction and speed. Carries ready pages to copy, for a round thing that is the window to the next place, a thing that leaves its picture or app, one that changes part by part or by outline, splits, merges, opens, unrolls or travels, and a whole hand-over. Use once the beats exist, when planning which thing becomes which, when writing a join, or when a film feels like pages replacing each other. Not for lines and drawn pictures (fv-shapes), for movement inside a scene or for camera moves.
license: Apache-2.0
metadata:
  version: 0.6.0
---

# Let one thing become the next

In a connected film the next picture is born from this one, so the viewer never starts again. Nobody should
notice a trick. Work in these six steps, in order; each leaves something to look at.

## 1. Look before you change

You must copy: a film drawn from nothing with these pages open was rejected as faked. Keep the page, the
scripts and the order of `move.js`; the shapes are yours. Choose from the top; of two rows that fit, the one
whose parts move like yours. Open only that reference.

| You want | Open | Copy from `examples/` |
|---|---|---|
| nothing to change shape: all else leaves, one form stays | [hand-over](references/hand-over.md) | none is needed |
| a round thing to be the window to the next place | [window](references/window.md) | `window` |
| a thing to leave its picture, card or app, and go on | [leave](references/leave.md) | `leave` |
| a small thing to open into the next place | [unfold](references/unfold.md) | `open` |
| a ring to become a line, a line a ring | [unfold](references/unfold.md) | `unroll` |
| a thing to carry the eye along a way | [path](references/path.md) | `path` |
| a thing of hard parts to become another: books, houses, a tool | [parts](references/parts.md) | `parts` |
| the same with cloth, poles, ropes: a tent, a boat, an umbrella | [parts](references/parts.md) | `gust` |
| one solid shape to become one that is like it | [outline](references/outline.md) | `outline` |
| one to become many, or many one | [split and merge](references/split-merge.md) | `split` |
| the plan of a whole film's joins | [hand-over](references/hand-over.md) | `gust` |

`cp -R <this skill>/examples/window beats/window`, and in `film.json` `{ "id": "window", "dur": 5, "dir":
"beats/window" }`, with the reference's seconds. Then `framevise cues build` (it writes `times.js`) and
`framevise render window`. **Look at these frames now.** Yours must not look worse.

## 2. Choose the pair by its silhouette

**What is already in the picture that can be the next thing?** List every round thing, line, edge, light and
empty place in this scene and in the next. Then draw both things on **one still**, in the same place, with the
outlines that the page will use:

```js
make("path", { d: OLD, class: "old" }); make("path", { d: NEW, class: "new" });   // half transparent
```

They must already agree: the large masses lie on each other, long on long, round on round. If not, do not
write the change: turn one, look from another side, change a size, or take another thing. Keep `pair.png`.

- **Good:** a wine glass and a tree. Bowl on crown, stem on trunk, foot on the shade below.
- **Bad:** a teapot and a steam train from the side. A ball and a long bar: the middle is an egg. **Mended by
  the angle:** the train comes towards us. Its round front is the belly, its chimney the knob.

## 3. Four lines, before any code

```
<thing> becomes <thing>, because <cause>
1 parts: <part> becomes <part>, held by <what> on the way; … ; what leaves, and how
2 stays: what keeps its place, size or speed; what stays empty behind it
3 five moments: at 0, ¼, ½, ¾ and 1 of the change I see <name or clean simple shape>
4 first still frame: what makes the new thing readable at once
```

- **The cause must be seen before the change, and be big enough for it.** One drop does not make a lake: a
  tipped bucket does, or we come so close that the drop is one. If the change could happen without the cause,
  it is an effect: find another, or cut plainly.
- **Nothing that has weight may hang in the air.** Each part stands on something, hangs from something, or is
  thrown and falls; a ball does not stay up to be the sun. Water is level and fills what holds it, and a wave
  is its own edge that rises, not a hump drawn on it.
- **Each of the five moments must have a name,** or be a clean line, bar, disc or ring. Never a blob, a wedge
  or an egg. So parts slide, turn and get longer, one after another. **Cut, do not bend:** a disc that sinks
  to its middle is a hull, because the water's edge cuts it. A ring stays a circle, and is a full disc first.
  Blend two outlines only if step 2 showed that they are nearly one.
- **The place changes by the same cause,** and its lines have work too: the table's far edge is the horizon. A
  wall that is suddenly sky is a cut in disguise.

*Comb becomes fence, because it is pressed into the ground. 1: spine becomes rail, held by the hand, teeth
become pickets, held by the earth. 2: the spine's height. 3: comb · comb with its teeth in the ground · a bar
on posts · the posts grow · fence. 4: grass at its foot, a gate left open.*

## 4. Measure the target, never place it by eye

Draw the **next** scene first, in its first moment (for one join alone: the new thing at rest), and ask it:
where is the thing, and how large? Size goes in ratios. The place is reached at about 80 % of the move, before
the size, so that nothing slides at the end. On the last frame the two are one picture: swap in one frame,
with no fade.

```js
const now = { x: 566, y: 986, r: 29 }, next = { x: 560, y: 545, r: 170 };   // asked, not guessed
const K = next.r / now.r;                                                    // how much closer
const at = (t, from, to) => {
  const u = fvMotion.travel(t, from, to), way = fvMotion.travel(t, from, from + 0.8 * (to - from));
  return { x: fvMotion.mix(now.x, next.x, way), y: fvMotion.mix(now.y, next.y, way), k: K ** u };
};
```

Draw the old scene `k` times as large round `now`, the new one `k / K` times round `next`, both at `at(…)`.

## 5. Change the copy, one thing at a time

In `move.js`: `1 SHAPE`, then `2 PATH`, then `3 TIMES`, and look after each.

**Before you time anything, look at your five moments.** Write the change as one function of a number from 0
to 1, and run it evenly: `play((t) => change(t / DUR))`. A strip of five frames is the test. An ugly one is
mended by the pair or by the order of the parts, never by the easing. Only then come the times.

**Give the seconds away:** the old thing known, 0.5 to 1 s · the cause · the change · then the new thing
**does one thing of its own** (the boat sails off, the jellyfish swims away). Still alive after 1.5 s and
nothing new? The page ends there, or the next cause comes.

- Colours are in `look/look.css`, by each part's name, light and shadow in `look/look.js`: both may change
  after the grey film, `move.js` may not.
- A wide page (16x9), another name or length, and playing it in a browser: [page](references/page.md).
- `scripts/` holds the functions that the examples carry, `keys.js` of `fv-motion` poses and a clock. Write no
  second set. Never add up from frame to frame, never use `Math.random`, set every attribute on every frame.

## 6. See where it went wrong

Work in the loop of `fv-eye`, `references/loop.md`: at least three turns, a strip in each.

- **8 to 12 frames across the join.** Cover all but one: can you name the thing? What hangs in the air? Two
  half-transparent pictures are a fade. Six equal frames after it are a wait.
- **Point at the centre of attention** in the last frame before and the first after. Your finger must not
  move.
- **Tell the user:** "Place, size and speed agree across the join. Does your eye stay on it, or did you notice
  a trick?" Show two versions of one join, not of the film.

## Rules

1. **Something must survive every change:** an object, an outline, a line. How often is the user's taste.
2. **Place, size, direction and speed must match on both sides.** A speed that is zero for one frame is a
   seam.
3. **Parts become parts, by their role,** and in the same number. What hangs becomes what hangs: the stripes
   of a shop awning became a bridge's cables, its scallops the arches.
4. **Hold the old thing large and at rest before it changes.** If nobody knew it, nothing changed.
5. **The place it left must stay empty.** The hole proves that this is the same thing and not a copy.
6. **One weak join spoils its neighbours.** Look at the whole film after every change, and cut it.
7. **Take the right time:** 0.7 to 1 s for one part or one move, about 2 s for a thing of several parts, 2 to
   4 s only when the whole view turns.
8. **What happens must change the thing:** bent, split, lit, emptied, carried off. Else the scene was a visit.
9. **Try: one shape carries the whole film,** with no cut and no fade. It must be a shape that the subject
   truly has: [hand-over](references/hand-over.md).
10. **The new thing must be right from its first frame:** unfinished perhaps, never crushed or half shut.

**What code cannot do here.** Drawn bodies, faces and hands slide and stare. Show what they did (a print, a
moving door), or use a picture or footage. Test a body or a new material, moving, before any stills of the
look.
