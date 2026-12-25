---
name: fv-shapes
description: Draws in a framevise film with ready pages to copy and change - one line that draws a picture, handwriting in ink, a sketch that becomes a plan, a stem that grows with leaves that unfold, one part repeated into a flower, lines that make room, a rope with weight. Says which drawing library is worth its place, and its licence. Use when a scene needs a drawn thing, a diagram, a sketched look or a living line. Not for how one thing becomes the next (fv-connect), for light and colour, or for charts.
license: Apache-2.0
metadata:
  version: 0.2.0
---

# Draw with lines that behave

A line on a screen is free, so it looks cheap. It is worth looking at when it behaves like something:
a pen that slows in a curve, a pencil that misses its corner, a rope that is as long as it was before.

## Copy, run, change

A film was made with nearly all of these pages open, and still drawn from nothing. It took minutes and
was rejected as faked. Reading is not using. So:

1. **Find one row** in the table below. Open that one reference, not all of them.
2. **Copy the whole folder** it names into your film. Everything the page needs is inside:
   `cp -R <this skill>/examples/stem beats/stem`
3. **Name it in `film.json`,** with the seconds that the reference gives:
   `{ "id": "stem", "dur": 5.4, "dir": "beats/stem" }`. Then `framevise cues build` and
   `framevise render stem`.
4. **Look at the frames before you change anything** and compare them with "The strip, in words". That
   is your measure: what you make must not look worse.
5. **Change the marked places in `move.js`, one at a time,** and look after each: `1 SHAPE`, then
   `2 PATH`, then `3 TIMES`. `look/look.css` holds one example's
   colours, by each part's name. Take your film's own there, and draw light and shadow in
   `look/look.js`: both may still change after the grey film, `move.js` may not.

For another name change the folder, `beat.json` (twice) and `film.json`. For another length change
`dur` and `data-duration` together. To watch the page alone, open `9x16.html#play` in a browser.

## You want this, open that

| You want | Open | Copy from `examples/` |
|---|---|---|
| something that grows: a plant, a stalk, a branch | [stem](references/stem.md) | `stem` |
| one line that draws a house, a map, a way | [draw on](references/draw-on.md) | `draw` |
| a word or an underline written by hand | [ink](references/ink.md) | `ink` |
| a sketch that becomes the exact thing | [pencil](references/pencil.md) | `pencil` |
| a flower, a fan, a shell, a dial, from one part | [repeat](references/repeat.md) | `repeat` |
| water, wind, attention: many lines and one body | [field](references/field.md) | `field` |
| a rope, a string, something that lands and is thrown | [string](references/string.md) | `string` |
| widths, ends, depth, and the traps of SVG | [svg](references/svg.md) | |
| to know if a library would do it better, and if you may use it | [libraries](references/libraries.md) | |

**What code cannot draw well here, and what to do instead**

| Not | Instead |
|---|---|
| a foot or a shoe that steps, a hand that takes | its trace: the print, the bent grass, the thing that is gone or crushed. The liked example has a ball that is thrown, not a person who throws |
| a face, a feeling | what it does to things: a light goes on, a cup is pushed away. Or a drawing or a photo from the user |
| a body in motion, an animal | a thing with one joint or none: a kite, a bird of two wings that glides, a paper figure. Test it alone, moving, before the look |
| growth by scaling: leaves or flowers that get larger all at once | `stem`: only the tip is new, each leaf comes when the stem has passed its place |
| the world cut open like a school book | a few things at one distance, on much empty ground |

**Marks.** CONFIRMED: the owner of these rules said it. PROPOSED: we made it, rendered it and looked
at it, and the rule is our reading. TO TEST: not proved. He liked a reel of such lines and one of
such shapes, each as a whole and not pattern by pattern. A number is one case that worked, in a
picture 1080 px wide: take the reason, and work out your own number.

## Rules

1. **Say what the line is before you draw it.** PROPOSED. Ink, pencil, rope, wire, water, the edge of
   a thing. That decides its width, its ends, its speed and how it leaves. "A line" decides nothing.
2. **One kind of line for a film.** PROPOSED. Two kinds need a reason: the sketch and the plan.
3. **Somebody draws it.** PROPOSED. A line that grows needs a pen, a ball, a hand or a light at its
   end, or a cause at its start. Lines that grow by themselves everywhere look like a loading screen.
4. **Fewer, thicker, slower.** PROPOSED. A phone shows a line under 6 px as grey. Leave the picture
   alone for half a second when it is done.
5. **The same line in every frame.** PROPOSED, craft. All that is irregular comes from a fixed number,
   never from `Math.random`. A wobble that is new in each frame boils.
6. **It leaves by its own nature.** PROPOSED. Ink runs out after the pen, a rope falls, a drawn line is
   pulled away from its start. Fading is for when it has no nature.

## How to see that it went wrong

First the working loop in `fv-eye`, `references/loop.md`: at least three turns, a strip in each. Then:

- **A strip of 12 to 16 frames, 200 px wide each.** You must name the thing from the first half of it.
- **One frame at full size,** where two lines meet and where a line ends: gaps, spikes, blobs.
- **Render the strip twice, the second time backwards.** Any difference is a script that remembers.

**Tell the user:** "Is it clear what is being drawn before it is finished? Does the line feel like
ink, pencil or rope, or like a program?"

**The scripts.** Each example carries copies of all it needs. `scripts/` is where they come from: take a
file from there only to add it to a page you already have. The common ones live in the skill
`fv-connect`, beside this one: [motion.js](../fv-connect/scripts/motion.js) (all easing),
[path.js](../fv-connect/scripts/path.js), [page.js](../fv-connect/scripts/page.js). Time goes in, a
drawing comes out, nothing is remembered.
