---
name: fv-motion
description: Makes things in a framevise film move as if they had weight, with a cause, a landing that others notice, feet that hold the floor, true springs, poses set by hand with late parts, and a clock that waits where people read. Use when writing move.js for the grey film, or when movement floats, slides, rushes the words or feels like a web page. Not for joins between scenes, the camera or timing the whole story.
license: Apache-2.0
metadata:
  version: 0.3.0
---

# Move things as if they had weight

In a film a thing is pushed, falls, lands, disturbs what is near, and rests.

## Rules

1. **Anything that falls, rolls or lands must follow real physics.** Everybody knows falling, so a wrong
   fall floats at once. One gravity for the whole picture. If you simulate, do it once, store it, and
   play it by time. Code for a fall and a walk: [fall-and-walk](references/fall-and-walk.md).
2. **Prepare, act, settle.** A small move the other way says that it takes effort. A small overshoot
   that dies says that it had speed. Heavy is slow; loose rings longer.
3. **Contact must have consequences,** on the same frame: squash, dust, a nudge of the camera, a sound.
   A heavy coin: 20 % squash, fading as `e^(-7.5t)·cos(15t)`. If nothing notices, it weighed nothing.
4. **Feet and rolling things must never slide.** The floor passes at the speed of the planted foot; a
   wheel turns by distance ÷ radius. Two numbers for one speed will disagree, and it skates.
5. **A figure must never change size by accident.** It reads as an error.
6. **One thing moves at a time, and each arrival rests** a few tenths of a second. Parts of one thing
   may follow each other. What leaves goes quicker than it came. A hand rests before it presses.
7. **An effort only gets stronger.** Who pushes, climbs or pulls may pause; it never steps back to
   weaker, or it looks like a loop.
8. **A thing moves only to do a job.** It comes out of something, for a cause, then rests.
9. **Alive means small, irregular and never quite still:** breath, a shift of weight, the eyes first. Use
   two rates that never line up; one even wave is a machine. A dead object may be still.

**A hand** starts and stops softly: `travel`, in moves of 0.06 to 0.7 s, on a path bent by 1 to 7 px. A
straight path looks like a program.

## Springs: half of living movement

For what hangs, rings, or answers a push. `w` is the speed in radians a second, `z` the damping ratio.
**Stiffness is `w²`, damping is `2·z·w`,** for a mass of 1. In a drawn body the hip leads, far parts are slower:

| Part | `w`, `z` | stiffness, damping |
|---|---|---|
| hip, facing | 34, 0.72 · 34, 1 | 1156, 49 · 1156, 68 |
| lean | 23, 0.72 | 529, 33 |
| spine, head | 17, 0.58 · 15.5, 0.55 | 289, 20 · 240, 17 |
| near arm, elbow | 19, 0.6 · 13.5, 0.55 | 361, 23 · 182, 15 |
| far arm, elbow | 16.5, 0.6 · 12, 0.55 | 272, 20 · 144, 13 |

**The trap:** some code calls `w, z` "stiffness, damping", and some really takes stiffness and damping (190,
13 is `w` 13.8, `z` 0.47). Read the formula, never the comment. `17, 0.58` taken as stiffness and damping
swings 80 % past its goal, not 11 %. This proves it, and prints nothing when all is right:

```js
let x = 0, v = 0;                                              // one true spring, step by step
const w = 17, z = 0.58, dt = 1e-5;
for (let t = 0; t < 0.2; t += dt) { v += (w * w * (1 - x) - 2 * z * w * v) * dt; x += v * dt; }
console.assert(Math.abs(x - fvMotion.spring(0.2, w / (2 * Math.PI), z)) < 1e-3, "not the same spring");
```

`fvMotion.spring(since, hz, damping)` takes turns a second: `hz = w / 2π`. `fvKeys.follow(goal, w, z)` hangs a
part on a goal that moves.

## Poses by hand: the other half

The hardest moments are posed, not simulated. Write whole poses with their seconds. The body reads them
now, and **each part reads the same keys 0.03 to 0.12 s later,** the farthest last. Easier than springs: try
it first, with [keys.js](scripts/keys.js):

```js
const at = fvKeys.poses([
  [0.0, { back: 0, head: 0 }], [0.3, { back: -6, head: -9 }],  // it leans back first
  [0.6, { back: 24, head: 30 }], [1.4, { back: 20, head: 18 }], // the act; then it settles
]);
const pose = (t) => ({ back: at(t, "back"), head: at(t - 0.08, "head"), tail: at(t - 0.12, "back") });
```

## A clock that waits

One number (the hour, the way, the count) drives everything. Its clock runs where we look and nearly
stands where we read. `fvKeys.curve` makes the clock from `[second,
value]` keys, `fvKeys.seconds(line)` says how long a line must stay. **All rests before a line comes, about
0.3 s,** and the line is gone before it runs again. The line to feel gets 0.5 s more.

**Copy** `examples/wait` (10.2 s): a sunflower follows the sun, turns back at night, and waits. Change
`PLAN`, then `1 SHAPE`, then `2 PATH`. Stem, head and petals show late parts, the leaves show `follow`.

## A leading character

Draw them **once**, as parts (head, ears, body, tail) with a few poses. Judge them alone on one sheet,
before any scene, and use that same drawing everywhere. One odd detail makes them somebody. Let one part
tell the story: it moves, the rest waits.

## What failed, and what cured it

| Fault | What the viewer feels | Cure |
|---|---|---|
| A fall at nearly even speed | floating | stop at the edge, rock, tip, then constant acceleration |
| A leap along a drawn curve | not natural | a true throw: speed at the start, then only gravity |
| A run with changing size and a free floor | slipping | one size; floor speed taken from the step |
| Hands that drift off what they hold | broken | fix the hand to the thing, then work out the arm |
| A pose that does not read, bent further each time | nothing | change what the body does: kneel, not lean |
| A whole body changing posture | strange | **not solved.** From held pose to held pose, or one part acts; show it early |

## How to see that it went wrong

- **A fall:** list height against time. The change of speed must be the same in each row.
- **A foot:** print its place on the floor while it is planted. It must be one number.
- **Starts and stops:** if many things share the same frame, it is a machine.
- **A strip of 8 to 12 frames:** no travel without a cause, no limb that changes side in one frame.
- **After each landing,** name what else noticed.

**Tell the user:** "The fall is a true curve and the feet hold. Whether it feels heavy, only you can
say."
