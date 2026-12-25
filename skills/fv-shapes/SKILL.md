---
name: fv-shapes
description: Draws in a framevise film with ready pages to copy and change - one line that draws a picture, handwriting in ink, a sketch that becomes a plan, a stem that grows with leaves that unfold, one part repeated into a flower, lines that make room, a rope with weight. Says which drawing library is worth its place, and its licence. Use when a scene needs a drawn thing, a diagram, a sketched look or a living line. Not for how one thing becomes the next (fv-connect), for light and colour, or for charts.
license: Apache-2.0
metadata:
  version: 0.3.0
---

# Draw with lines that behave

A line on a screen is free, so it looks cheap. It is worth looking at when it behaves like something:
a pen that slows in a curve, a pencil that misses its corner, a rope that is as long as it was before.

## Copy, run, change

Reading is not using: a film drawn from nothing beside these open pages was rejected as faked. So:

1. **Find one row** in the table below. Open that one reference, not all of them.
2. **Copy the whole folder** it names into your film. Everything the page needs is inside:
   `cp -R <this skill>/examples/stem beats/stem`
3. **Name it in `film.json`,** with the seconds that the reference gives:
   `{ "id": "stem", "dur": 5.4, "dir": "beats/stem" }`. Then `{{profile.cli.name}} cues build` and
   `{{profile.cli.name}} render stem`.
4. **Look at the frames before you change anything** and compare them with "The strip, in words". That
   is your measure: what you make must not look worse.
5. **Change the marked places in `move.js`, one at a time,** and look after each: `1 SHAPE`, then
   `2 PATH`, then `3 TIMES`. Colours are in `look/look.css`, light and shadow in `look/look.js`: only those
   two may still change once the animatic is approved.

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

**What code cannot draw well, and what to do instead**

| Not | Instead |
|---|---|
| a realistic person, a shaded face, a hand with fingers | a figure in one flat material, or its trace: the print, the bent grass, the thing that is gone: `fv-light`, "People and hands" |
| a feeling on a face | what it does to things: a light goes on, a cup is pushed away |
| an animal or a body in motion | a thing with one joint or none: a kite, a bird of two wings that glides, a paper figure. Test it alone, moving, before the look |
| growth by scaling | `stem`: only the tip is new, each leaf comes when the stem has passed its place |
| the world cut open like a school book | a few things at one distance, on much empty ground |

**Many small parts: one canvas.** More than a few hundred nodes that change in each frame are slow. Then
draw all of it in one function of the time, `draw(t)`, on one `<canvas>`: nothing is remembered, so any
frame can be drawn alone, and on each `hf-seek` the whole picture is drawn anew.

## Rules

1. **Must: say what the line is before you draw it.** Ink, pencil, rope, wire, water, the edge of a thing.
   That decides its width, its ends, its speed and how it leaves.
2. **Good: one kind of line for a film.** Two kinds need a reason: the sketch and the plan.
3. **Good: somebody draws it.** A line that grows needs a pen, a ball, a hand or a light at its end, or a
   cause at its start. Lines that grow by themselves look like a loading screen.
4. **Good: fewer, thicker, slower.** A phone shows a line under 6 px (at 1080 wide) as grey. Leave the
   finished picture alone for half a second.
5. **Must: the same line in every frame.** All that is irregular comes from a fixed number, never from
   `Math.random`. A wobble that is new in each frame boils.
6. **Good: it leaves by its own nature.** Ink runs out after the pen, a rope falls, a drawn line is pulled
   away from its start. Fading is for when it has no nature.

## How to see that it went wrong

First the working loop in `fv-eye`: at least three turns, a strip in each. Then:

- **A strip of 12 to 16 frames, 200 px wide each.** You must name the thing from the first half of it.
- **One frame at full size,** where two lines meet and where a line ends: gaps, spikes, blobs.
- **Render the strip twice, the second time backwards.** Any difference is a script that remembers.

**Tell the user:** "Is it clear what is being drawn before it is finished? Does the line feel like
ink, pencil or rope, or like a program?"

**The scripts.** Each example carries copies of all it needs. `scripts/` is where they come from; the
common ones live in `fv-connect`: [motion.js](../fv-connect/scripts/motion.js) (all easing),
[path.js](../fv-connect/scripts/path.js), [page.js](../fv-connect/scripts/page.js).
