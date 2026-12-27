# Weight and springs

## What weight is on a screen

Nothing on a screen weighs anything. People believe in weight when they see three things:

1. **It is hard to start and hard to stop.** Heavy things take time to get going, and then nothing turns them quickly.
2. **It lands once.** Light things bounce and ring. Heavy things arrive and stay.
3. **The others notice.** The floor gives way, the neighbours jump, dust comes up, the picture shakes a little, there is a sound. A heavy thing that nobody notices is a picture of a heavy thing.

The third one does most of the work.

## Falling and throwing

A fall is `half × gravity × time²`: slow at first, then faster until it hits. Choose the gravity from the picture: `gravity = 2 × height ÷ time²`. Keep one gravity for everything in the scene, or things seem to live in different worlds.

A throw is the same fall plus a speed that never changes sideways.

## What a spring is

A spring pulls a thing to its place, and the further away it is, the harder it pulls. It needs no fixed time. It can be pushed again in the middle of a move and simply goes on, with the speed it had. That is why pushed things feel right with it.

- **Stiffness:** how strong the pull is. More is faster.
- **Damping:** how much it is braked. Little rings, a lot creeps.
- **Mass:** how slowly it answers. **Raise the damping together with the mass.** Mass alone wobbles for a long time and reads as jelly.
- **Velocity:** the speed it already has when it starts, in whole ways per second.

| Reads as | mass, stiffness, damping | 90% there | goes past | seems still |
|---|---|---|---|---|
| light | 1, 620, 15 | 0.07 s | 37% | 0.57 s |
| middle | 2, 560, 38 | 0.14 s | 11% | 0.50 s |
| heavy | 4, 500, 56 | 0.22 s | 8% | 0.57 s |
| soft, nobody pushes it | 1, 110, 17 | 0.29 s | 1% | 0.59 s |

```js
const { spring, sum, shake } = fvSpring;
const card = spring({ mass: 4, stiffness: 500, damping: 56 });
const y = 200 + 300 * card(t - 1);                         // the push comes at second 1

// Pushed twice: add the pushes. A new push never stops the old one.
const x = sum(100, [[1, 240, card], [1.3, -80, card]], t); // [second, how far, which spring]

const cup = 900 - 14 * shake(t - 1.35, 26, 7);             // a neighbour that jumps and calms down
```

## Making a hit feel caused

- The thing that pushes and the edge it touches use the **same spring**, so the gap between them never changes.
- Start that spring with the speed that is left after the hit, about 60 to 75%.
- The far side answers a moment later than the near side. The push runs through the thing and squeezes it a little.
- Neighbours answer less the further away they are, and things inside other things answer last.
- Two things must not go through each other. When a spring would do that, stop it at the neighbour.

## Stretch and squash

Longer in the direction of the speed, flatter on the hit, and always the same amount of material: if it gets 10% wider it gets about 9% lower. Rubber and honey do it a lot, stone and glass not at all. Letters do not: move words, do not stretch them.

## How it goes wrong

- **Everything bounces.** A bounce says light and playful. On a bank, a warning or a goodbye it says the wrong thing.
- **"Stiffness" and "damping" mean different things in different code.** Some libraries use real physics, others a number from 0 to 1. Look at the first half second in a strip before you trust the names.
- **It never quite stops.** A spring creeps for a long time. People stop seeing it at about 1% from its place; plan the next beat with that, not with the end the library gives.
- **A pile of many things.** Do not write it by hand. Use real physics once, save every position, and play it by time.
