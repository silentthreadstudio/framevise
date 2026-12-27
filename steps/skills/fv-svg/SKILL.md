---
name: fv-svg
description: "Makes shapes and letters live: one outline becomes another, lines draw themselves, letters get pulled. Use for logos, icons, morphs and moving type."
metadata:
  version: 1.0.0
---

# Shapes, lines and letters

## What it is

A shape is a line around something. Because it is a line, it can be pulled, bent, opened, cut and drawn while people watch. A logo or a letter that people have already seen as a letter, and that then does a job, is remembered.

## Which way

| You want | Do | Not |
|---|---|---|
| one solid shape to become one like it | morph the outline: `scripts/morph.js` | when the middle has no name: a blob is a mistake |
| a thing of parts to become another | move the parts, one after another | one outline for all |
| one to become several | let it stretch and snap: `morph.js` does it for one into many | several that grow from nothing |
| a line to appear | draw it along its length, fast where it is straight, slower in bends | every line at the same speed |
| a letter to act | take its real outline from the font and pull its real points: [letters](references/letters.md) | stretch the letter like a picture |
| hundreds of small shapes | a canvas: `fv-canvas` | hundreds of SVG elements with filters |

Choose the pair first. Draw both on one still, half transparent, in the same place. The big masses must lie on each other. If they do not, turn one, choose another, or cut.

## The name as the tool

Look at the letters of the name for things they already are. An O is a ring, a button, a lens, a wheel. An L is a corner or a straw. An accent is a pointer. An I is a wall, a slider, a door. One letter may be that thing from the start; show the word to somebody new and ask what it says. Leave room where the letter will grow. Whole name first and last, so that people know what they saw.

## What makes a morph feel good

- **Something causes it:** a pull, a press, a hit. It starts where it is touched.
- **The mass stays.** Thinner when it gets longer, fatter when it is pressed.
- **Corners go to corners.** An arm swings in a bow; it does not shrink and grow again.
- **It goes a little too far and settles.** Morph from 0 to 1, and add the overshoot as a squash of the whole thing after it.
- **Look at the middle.** At 25, 50 and 75 percent it must be something you can name, or a clean bar, disc or ring.

## Use the script

```js
const f = ownMorph(pathA, pathB);            // both as filled outlines, fill-rule evenodd
path.setAttribute('d', f(k));                // k from 0 to 1
ownMorph(L, corner, { turn: Math.PI / 2 });  // tell it which way it turns
ownMorph(ring, drips, { fat: .05, lag: .6 }); // soft: stays thick, the ends come last
```

It is good at: letter to button, L to corner, one into three, ring to something liquid. It is bad at: star to heart, two into three, M to W, open lines, arcs (`A` in a path). It needs up to 26 ms a picture when it splits. For those pairs use Anime.js `morphTo`, or move parts.

## How it goes wrong

| What you see | Try |
|---|---|
| It turns for no reason | another start point, or `turn` |
| The hole of an O jumps | move the hole apart; let it close with the shape |
| Letters cross themselves | variable fonts have overlapping parts: join them once (Paper.js `unite`) before the film |
| Corners become round on the way | fewer curves in A, or the same number of corners in both |
| The end is a little off | on the last picture draw the real shape, not the morph |
| Small shapes on a phone | the thing that changes fills a third of the picture |

## Open next

| When | Read |
|---|---|
| letters or a logo do something | [letters](references/letters.md) |
| you need a timeline, line drawing, a path to follow | [Anime.js](references/anime.md) |
