---
name: fv-motion
description: Makes things in a framevise film move as if they had weight, with a cause, a landing that others notice, feet that hold the floor, and rest. Use when writing move.js for the grey film, or when movement floats, slides or feels like a web page. Not for joins between scenes, the camera or timing the whole story.
license: Apache-2.0
metadata:
  version: 0.2.0
---

# Move things as if they had weight

In a film a thing is pushed, falls, lands, disturbs what is near, and rests.

**Marks.** These rules come from one person's films. CONFIRMED: he said it. PROPOSED: films he
approved do it, and the rule is our reading of why. TO TEST: no approved film proves it. *Craft*:
use it for anyone. *Taste*: offer it, and let the user choose. Advice with no mark is ours and
untested. A number is one case that worked, in a picture 1080 px wide: take the reason, and work out
your own number.

## Rules

1. **Real physics for anything that falls, rolls or lands.** CONFIRMED, craft. Everybody knows
   falling, so a wrong fall is felt at once, as floating. Use one gravity for the whole picture. If
   you simulate, do it once, store it, and play it by time.
2. **Prepare, act, settle.** PROPOSED, craft. A small move the other way says that something is
   coming and that it takes effort. A small overshoot that dies says that it had speed. Without them
   things switch on. Worked, as springs: 2.4 Hz with damping 0.55 for small interface parts; 1.4 Hz
   and 0.68 for a heavy box dividing; 4.6 Hz and 0.78 for one device quickly changing into another.
   Heavy is slow; loose rings longer.
3. **Contact has consequences.** PROPOSED, craft. Squash, dust, a nudge of the camera and a sound,
   on the same frame. If nothing around it notices, it weighed nothing. Worked, for a heavy coin: 20
   % squash, fading as `e^(-7.5t)·cos(15t)`.
4. **Feet and rolling things never slide.** CONFIRMED, craft. The floor passes at the speed of the
   planted foot; a wheel turns by distance ÷ radius. If two numbers set these, they will disagree,
   and it skates.
5. **A figure never changes size by accident.** CONFIRMED, craft. It reads as an error.
6. **One thing moves at a time, and each arrival rests.** PROPOSED, craft. The eye follows one
   thing. The rest is a breath, a few tenths of a second, and in a run it shrinks to nothing. Parts
   of one thing may follow each other; that is still one. What leaves goes quicker than it came.
   Worked, for a click: the pointer stood still 0.20 s before pressing, 0.07 s down, 0.06 s held.
7. **Alive means small, irregular and never quite still.** PROPOSED, craft. Breath, a shift of
   weight, the eyes first. One even wave is a machine: use two rates that never line up. A dead
   object may be still.

**A hand** starts and stops softly: `u³(10 − 15u + 6u²)`, in moves of 0.06 to 0.7 s, on a path bent
by 1 to 7 px. A straight path looks like a program. **A drawn body** is not one block: the spine
leads, elbows and head arrive last, and every joint has a top speed. Worked stiffness: spine 17 to
34, elbows 12 to 13.5.

**A leading character.** PROPOSED, from one approved sketch, not yet a film. Draw them **once**, as
parts (head, ears, body, tail) with a few poses. Judge them alone on one sheet, before any scene.
Then use that same drawing everywhere, so they never become somebody else. One odd detail makes them
somebody; a tidy, even one could be any mascot. Let one part tell the story: it moves, the rest
waits.

## What failed, and what cured it

| Fault | What the viewer feels | Cure |
|---|---|---|
| A fall at nearly even speed | floating | stop at the edge, rock, tip, then constant acceleration |
| A leap along a drawn curve | not natural | a true throw: speed at the start, then only gravity |
| A run with changing size and a free floor | strange, slipping | one size; floor speed taken from the step |
| A thing that flies and dances for show | strange, no reason | it comes out of something, for a cause, then rests |
| Hands that drift off what they hold | broken | fix the hand to the thing, then work out the arm from it |
| A pose that does not read, bent further each time | still nothing | change what the body does: kneel, not lean. PROPOSED |
| A whole body changing posture | strange | **not solved.** Go from held pose to held pose, or let one part act; show it early |

## Do this

A parcel is lifted a little, leaves its hook, and lands; a cup beside it jumps. One gravity serves
both.

```js
const clamp = (v) => Math.min(1, Math.max(0, v));
const soft = (u) => clamp(u) ** 2 * (3 - 2 * clamp(u));
const G = 4200, HANG = 500, FLOOR = 1260;           // px and px/s², for a parcel 240 px high
const GO = 1.0, LIFT = 16, FALL = Math.sqrt((2 * (FLOOR - HANG + LIFT)) / G), LAND = GO + FALL;
const fade = (s, loss, turn) => (s < 0 ? 0 : Math.exp(-loss * s) * Math.cos(turn * s));
function parcelScene(t) {
  const s = t - LAND, down = Math.min(Math.max(0, t - GO), FALL), c = Math.max(0, s - 0.03);
  const squash = 0.18 * fade(s, 8, 16);
  return {
    parcel: { x: 540, y: HANG - LIFT * soft((t - GO + 0.3) / 0.3) + (G * down * down) / 2, size: 1 },
    squash: [1 / (1 - squash), 1 - squash],          // wider as it gets lower, from its bottom edge
    cup: { x: 800, y: FLOOR - Math.max(0, 600 * c - (G * c * c) / 2), size: 1 },
    nudge: 9 * fade(s, 11, 60),                      // the camera, for a moment
  };
}
// Walking: the step sets the floor. Keep the body centred by drawing everything at x - body(t).
const STEP = 180, BEAT = 0.42, body = (t) => (STEP / BEAT) * t;
const foot = (t, side) => {                          // side 0 or 1; where that foot is on the floor
  const n = t / (2 * BEAT) + side / 2, k = Math.floor(n);
  return 2 * STEP * (k - side / 2 + soft((n - k - 0.5) * 2)) + STEP / 2;
};
```

Choose `G` for your picture: how large is the thing, how long should the fall last?
`G = 2 × height ÷ time²`. Then keep it for everything there. Write your own action, first dead (one
ease, nothing else notices), then alive.

## How to see that it went wrong

- **A fall:** list height against time. The change of speed must be the same number in each row.
  Near zero floats.
- **A foot:** print its place on the floor while it is planted. It must be one number.
- **Starts and stops:** if many things share the same frame, it is a machine.
- **Sideways travel with no fall; a limb that changes side in one frame:** look at a strip of 8 to
  12 frames.
- **After each landing,** name what else noticed.

**Tell the user:** "The fall is a true curve and the feet hold. Whether it feels heavy, only you can
say."
