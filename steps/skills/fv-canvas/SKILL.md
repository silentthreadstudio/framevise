---
name: fv-canvas
description: "Moves hundreds or thousands of small things: grains, confetti, crowds, liquid, waves over the whole picture. Use when something breaks apart, flows or fills."
metadata:
  version: 1.0.0
---

# Many small things

## What it is

A crowd is one actor. People do not see ten thousand grains, they see a wind, a wall, a word that falls apart. So direct the crowd: where does it start, what does it want, who goes first?

## Which tool

| You have | Take |
|---|---|
| up to about 1,500 flat pieces | canvas 2D, nothing to install |
| up to 30,000 or more flat pieces, or a wave, a colour split, a melt over the whole picture | [PixiJS](references/pixi.md) |
| solid pieces with light | `fv-3d`, equal pieces |
| pieces that hit, pile up, push | `fv-motion`, falling and piling |
| something liquid | below |

## Rules

- **Second t, not "the step after".** Each piece knows its start, its goal, its delay and its own small chance, and its place is a function of t (`scripts/grains.js`). Then the same second is the same picture, also when you go back. If pieces influence each other (birds, sand), calculate once before the film, save, and read.
- **They leave where the cause touches.** The hand passes, and there the first ones come loose. Delay = distance from the touch, plus a little chance.
- **Not all equal:** three sizes, few big. 5 % do something else. Some come late.
- **Fewer and bigger.** Twenty thousand small ones looked like the noise of an old TV. A fifth as many, twice as big, with light from one side, looked like grains.
- **They become something,** and exactly: on the last picture draw the real shape or word.
- **Light:** paler on the side where the sun is. A soft shadow under the heap, not under each.

## Liquid

Draw each drop as a soft round spot into an unseen picture, add them up, and take everything above a limit as liquid. Its edge flows together by itself. Slope of the sum = how it catches the light. For the feeling: it hangs, gets thin, tears late; thick liquids are slower than you think. If it is the hero and seen near, make it in 3D.

## How it goes wrong

| What you see | Try |
|---|---|
| Noise, TV snow | fewer, bigger, one direction of light |
| An explosion in all directions | one wind, one goal |
| Everything arrives at the same moment | delay by distance, some stragglers |
| The grain jumps when you go back in time | chance from the number of the piece, never `Math.random()` |
| Slow | one picture sheet for all pieces, no shadow on each |
| Effect without a reason | what broke it? show that first |

## Open next

| When | Read | Use |
|---|---|---|
| a word or shape breaks apart and becomes another | | `scripts/grains.js` |
| more than some thousands, or an effect over everything | [PixiJS](references/pixi.md) | |
