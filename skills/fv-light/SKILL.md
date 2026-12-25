---
name: fv-light
description: Adds one main light, shadow, material, focus and motion blur to a framevise film whose movement is already approved, each for a meaning and within the time the machine can render. Says how to draw people and hands that are believed. Use while painting a look or the hardest scene, or when a finished frame looks flat, glowing or false. Not for choosing looks (fv-styleframes), movement, layout or a weak idea.
license: Apache-2.0
metadata:
  version: 0.3.0
---

# Depth and light, last

Light makes a good film better and a weak one slower to make. Begin when the animatic holds. All of it is
paint: it stays in `look/`, and no box moves.

## Rules

1. **Must: one main light with a direction, and every shadow agrees with it.** Shadows tell where things
   stand. One that disagrees looks pasted on. Write it first: "The light comes from **(where)**, because
   **(what)**, and falls on **(one thing)**."
2. **Must: one material, obeyed everywhere.** Paper has a thickness and fibres, ink pools, a screen has
   pixels. Two in one film without a reason look like two films. One texture over everything binds it.
3. **Good: flat first, depth when it means something.** If everything floats, nothing is lifted. In a film
   that worked a bank card was flat until it was picked up; then it got a shadow blurred by 40 px.
4. **Good: focus says where to look.** Blur over words says "do not read". A lens that searches goes past
   the thing, comes back too near, then finds it: 2.3 s in a film that worked.
5. **Good: motion blur follows measured speed.** Average several moments inside one frame, 1 when still, up
   to 36 when fastest, over half a frame. Too few, and a fast thing becomes copies.
6. **Good: light can act.** A lamp comes on, a shaft finds one thing. In a film that worked the sky fell to
   8.5 % and one shaft stayed on the character left alone.
7. **Good: one family of colours for one hour, and one large change of light at the turn of the story.**
8. **Must: under 20 minutes for the final render of 30 to 45 s.** What each effect costs:
   `fv-styleframes`, its [looks](../fv-styleframes/references/looks.md). Never offer ray tracing or soft
   3D that needs a graphics card: the render has none.

## Night, and far things

Paint in this order: sky or ground first, its lower colour is the air; layers from far to near, the far
ones paler and nearer to that colour; walls darker downwards, a thin pale edge where the sky falls on a
roof; lights last, **added** (`lighter`), with a small spill, or the blue turns them grey. Then one texture.

Night is not black: about 3 windows in 10 are lit, mostly warm, the others faint. A bright thing only
looks bright beside a dark one, so few lights, small. Code to copy: the look `night` in `fv-styleframes`.

## People and hands

**A realistic person drawn in code looks like a puppet. There is no cure, so do not plan one.** A drawn
figure in **one flat material** works: ink lines, cut paper, pixels, a black shape against a light. People
loved such figures. A whole film that rests on one character is not for this version of framevise.

| Avoid | Use instead |
|---|---|
| skin, shaded faces, fingers one by one, smooth 3D limbs | one stuff and one or two colours; a head, a body of one piece, arms as one line that bends once |
| a face that acts | the lean of the body, the head's turn, two dots for eyes; what the feeling does to a thing |
| a hand that takes | a mitten shape, seen from its back, already holding; or the thing moves and its shadow shows who |
| walking from the side | standing, sitting, leaning in; feet behind an edge; footprints |
| a new wobble in each frame | the same line drawn anew 6 to 8 times a second, or not at all |

Try the figure alone first, for 2 s, moving, at its size in the film. If you see a puppet, use its shadow,
its trace or its thing. A photo or drawing that the user gives is welcome.

## Do this

A paper moth circles a lamp. The blur comes from how far it travels, the shadow from where the lamp is.

```js
const FPS = 30, SHUTTER = 0.5, GAP = 6;                  // half a frame open; px between two moments
const moth = (t) => ({ x: 540 + 260 * Math.sin(5 * t), y: 600 + 90 * Math.sin(10 * t), lift: 60 + 40 * Math.cos(5 * t) });
const LAMP = { x: 540, y: 420, height: 700 };            // above the paper on which everything lies
/** The moments to draw for the frame at t. Draw each one and average them all, equally. */
function moments(at, t) {
  const open = SHUTTER / FPS, when = (u) => t + (u - 0.5) * open;
  const p = [0, 0.25, 0.5, 0.75, 1].map((u) => at(when(u)));
  const px = p.slice(1).reduce((sum, b, i) => sum + Math.hypot(b.x - p[i].x, b.y - p[i].y), 0);
  const n = Math.min(36, Math.max(1, Math.ceil(px / GAP)));
  return Array.from({ length: n }, (_, i) => when((i + 0.5) / n));
}
/** Away from the lamp, farther and softer the higher the thing is. At lift 0 it touches: sharp and dark. */
function shadow({ x, y, lift }) {
  const reach = lift / (LAMP.height - lift);
  return { x: x + (x - LAMP.x) * reach, y: y + (y - LAMP.y) * reach, blur: 2 + 0.25 * lift, dark: 0.5 / (1 + lift / 80) };
}
```

36 moments are 36 drawings of one frame: only the fast thing needs them. Add in this order and look after
each: light and shadow, material, focus, blur, grain. Stop when the next one says nothing new.

## How to see that it went wrong

- **Glow on everything.** Count the things that glow: each must be a source of light.
- **Blur over words that must be read.** Compare the same frame without it.
- **Separate copies of a fast thing.** Look at the fastest frame at full size.
- **A shadow that stays while its thing moves.** Look at a strip of 8 frames.
- **A preview under 30 frames a second.** People see the stutter and not the film: never show one.
- **Grain that sticks to the screen like dirt.** A film's grain is new in each frame, made from the frame's
  number. A material's grain belongs to the thing, and moves with it.

**Tell the user:** "The frames are sharp where you read. I cannot say how it feels in motion."
