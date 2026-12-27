---
name: fv-data
description: "Turns numbers, maps, routes and comparisons into something people feel and that stays true. Use when a video shows data, a chart, a map or a measurement."
metadata:
  version: 1.0.0
---

# Data

## What it is

A number is an answer. The film is the question before it. "271 ms" says nothing; a light that needs five seconds to come back, and then one that needs one, says all of it.

## The order

1. **One sentence people should take home.** One comparison, seldom two.
2. **True numbers,** with source, date and how it was measured. Better: measure it yourself (`fv-measure`). Write down what you do not know.
3. **What is it in the world?** Distance is a way, delay is waiting, share is a part of something, chance is a draw, growth is a climb, a sum is a heap. Show that thing. A chart is the last choice, not the first.
4. **Give it a body that travels:** one light, one drop, one coin goes through all scenes. People follow it, and it is what the numbers happen to.
5. **Number after the feeling.** First they wait, then they read how long.

## Rules that kept films honest and clear

- **One slowness.** If the far trip is shown 20 times slower, the near trip too. Say it on the picture.
- **Same scale** for what is compared, and bars start at zero. A line may start elsewhere, then say so.
- **Same place, same framing** for before and after. The eye compares by itself.
- **One colour has one meaning:** the thing that is measured. Everything else is quiet.
- **The number ends on the exact value** and stands still long enough: one second, and half a second for each more thing to read.
- **What you simplified is on the picture or in the post:** "straight line", "one day in March", "20 times slower".
- **A number that differs from person to person** has no exact end. Take the honest middle in plain words ("about a third"), one short line that it varies, and the range in the post.
- **A share shown in a body or a thing:** decide if height, length or area counts, and measure it on the picture. Area is what the eye believes.
- **Round for the ear, exact for the eye.** The voice says "about a quarter of a second".
- **Private data** (addresses, names, exact places) only after the user has seen it.

## One line, several jobs

The strongest thing we have found for data: the same points become the next picture. A route on a map pulls itself straight, now it is a length. The straight line bends into a ring, now it is a stopwatch. The ring shrinks, now it is the dot "you" on the map. Nothing is swapped, so nobody has to begin again. Write a table before you animate: *what leaves, what comes, where on the screen, at which second.* Script: `into` in `scripts/line.js`. 0.8 s for each change, then at least 0.7 s still.

## How it goes wrong

| What you see | Try |
|---|---|
| A dashboard | throw out all but one number |
| Labels over lines and other labels | check every text box against every line at every second, by code |
| Lost on the map | keep one known place in sight during the move: `hold` in `scripts/line.js` |
| Old number and new number over each other | the old one is gone before the new one comes |
| The counter jumps back to zero | it goes on, or it leaves |
| All bars grow at once | one after another, the important one last or alone |
| Many points appear in chance order | the true order: nearest first, oldest first |
| Impressive and forgotten | which one sentence was it? |

## Open next

| When | Read | Use |
|---|---|---|
| a line travels or changes its job, a camera on a map, a counter | | `scripts/line.js` |
| you need a map or a list of real places | [maps](references/maps.md) | |
| thousands of points | `fv-canvas` | |
