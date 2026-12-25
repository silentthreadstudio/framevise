---
name: fv-light
description: Adds focus, motion blur, one main light, shadow and material to a framevise film whose movement is already approved, each for a meaning and within the time the machine can render. Use on the look and the hardest scene, or when a finished frame looks flat, glowing or false. Not for movement, layout or fixing a weak idea.
license: Apache-2.0
metadata:
  version: 0.2.0
---

# Depth and light, last

Light makes a good film better and a weak one slower to make. Begin when the whole grey film holds.

**Marks.** These rules come from one person's films. CONFIRMED: he said it. PROPOSED: films he
approved do it, and the rule is our reading of why. TO TEST: no approved film proves it. *Craft*:
use it for anyone. *Taste*: offer it, and let the user choose. Advice with no mark is ours and
untested. A number is one case that worked, in a picture 1080 px wide: take the reason, and work out
your own number.

## Rules

1. **Focus says where to look.** PROPOSED, craft. Blur is for meaning, not for style. Blur over what
   must be read tells the viewer not to read it. Worked, for a light coming on far away at night:
   the lens went past it, came back too near, then found it, in 2.3 s.
2. **Motion blur follows measured speed.** PROPOSED, craft. Average several moments inside one
   frame. Too few, and a fast thing becomes separate copies; blur on a slow thing is only unsharp.
   Worked: from 1 moment when still to 36 in the fastest change, with the shutter open for half a
   frame.
3. **One main light with a direction,** and every shadow agrees with it. PROPOSED, craft. Shadows
   tell the viewer where things stand. If one disagrees, that thing looks pasted on.
4. **Light can act.** PROPOSED, craft. A lamp comes on, a shaft finds one thing. It moves attention
   with nothing else moving. Worked, for a character left alone: the sky's light fell to 8.5 %, and
   one shaft stayed on it.
5. **Choose one material and obey it.** PROPOSED, craft. Paper has thickness and fibre, ink pools, a
   screen has pixels. Two in one film, without a reason, look like two films.
6. **Flat first, depth when it means something.** PROPOSED, craft. If everything floats, nothing is
   lifted. Worked: a bank card was a flat picture until it was picked up; then it got a shadow
   blurred by 40 px and a warm edge.
7. **Time a few frames at full size before a look is chosen, and tell the time together with the
   look.** CONFIRMED, craft. The final render of a film of 30 to 45 s stays **under 20 minutes**. A
   look that needs hours, as ray tracing does, is not offered: the user falls in love with something
   you must take back. Take the heaviest frames, not the first. How to do it on each step:
   `fv-look`, "Time it".

## A scene worth lighting

PROPOSED, craft: read from films he approved. The rules are our reading.
- **One family of colours for one time of day,** and one large change of light, placed at a turn of
  the story. Then the viewer feels the hour, and that something has changed.
- **One texture over everything,** so that all things are one material. Grain worked at 0.012 of
  full brightness on a clean interface, 0.022 to 0.055 for horror.
- **Night is not black.** Walls get darker downwards; roof edges catch the sky. About 3 windows in
  10 were lit, mostly warm; the others were faint.

TO TEST: far things move towards the air's colour; lamplight is added after the blue, with a small
spill, or it turns grey. Order and code: [roofs at night](references/night.md).

## What failed, and what cured it

| Fault | What the viewer feels | Cure |
|---|---|---|
| A preview at 15 frames a second | stuttering; they judge that and not the film | preview at 30 or more. The final was 60 |
| People drawn in code | puppets | **no cure found.** Shadows on a wall helped a little. Do not plan a film on it |
| A full 3D look, liked, at 29 to 61 s a frame | never finished | leave it as a preview. A lighter method took 0.08 to 0.16 s, tested on one short scene only |

## Do this

A paper moth circles a lamp. The blur comes from how far it travels, and the shadow from where the
lamp is.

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

`GAP` is smaller for small, sharp things. 36 moments are 36 drawings for one frame.

1. Write one sentence: "The light comes from **(where)**, because **(what)**, and it falls on **(one
   thing)**."
2. Time a few frames of the hardest moment. Multiply by all the film's frames, in every format. Over
   20 minutes: a lighter look, not a longer wait.
3. Add in this order, and look after each: light and shadow, material, focus, blur, grain. Stop when
   the next one says nothing new.
4. In framevise all of this is paint: it stays in `look/`, and no box moves.

## How to see that it went wrong

- **Glow on everything.** Count the things that glow; each must be a source of light.
- **Blur over words that must be read.** Compare the same frame with and without it.
- **Separate copies of a fast thing.** Look at the fastest frame at full size.
- **A shadow that stays while its thing moves.** Look at a strip of 8 frames.
- **Grain that sticks to the screen.** Make it from the frame's number: new in each frame, the same
  when drawn again. Paper fibres belong to the thing, and move with it.

**Tell the user** the measured time, and: "The frames are sharp where you read. I cannot say how it
feels in motion."
