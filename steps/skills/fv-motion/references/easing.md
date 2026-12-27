# Easing: the speed inside a move

## What it is

An ease answers one question: at this part of the time, how much of the way is done? Time goes from 0 to 1, the way goes from 0 to 1, and the curve between them is the feeling.

Look at how steep it is. **Steep is fast, flat is slow.** The end of the curve is what people remember, because the eye is on the thing when it stops.

## What a cubic Bézier is

Four numbers draw the curve: `cubic-bezier(x1, y1, x2, y2)`. Think of two handles.

- The **first handle** (x1, y1) is the start. Pull it to the right and the start gets slower.
- The **second handle** (x2, y2) is the end. Pull it to the left and the end gets slower and longer.
- `x` is time and stays between 0 and 1. `y` is the way and may go outside: below 0 it steps back first, above 1 it goes past.

One curve can make one step back and one overshoot. For a ring that goes past more than once, use a spring.

## The ones worth knowing

| Name in `ease.js` | Numbers | Says | Good for |
|---|---|---|---|
| `arrive` | .16, 1, .3, 1 | sent here, settles softly | things that enter, answers to a click |
| `leave` | .7, 0, .84, 0 | pulled away | things that go out of the picture |
| `travel` | .65, 0, .35, 1 | carried from A to B | moves that start and end on screen |
| `soft` | .4, 0, .2, 1 | normal, quiet | small changes nobody should notice |
| `windup` | .5, -.35, .2, 1 | takes a step back, then goes | one important move |
| `past` | .2, 1.45, .35, 1 | arrives with too much energy | light, friendly things |
| `constant` | 0, 0, 1, 1 | a machine, time | belts, clocks, slow camera drifts, rotation |

They are starting points. Draw your own when the moment asks for it.

## How to choose

1. Does it **enter**? Slow end. Does it **leave**? Slow start, and shorter than it came in: nobody waits for what is over.
2. Does it stay on screen the whole time? Slow at both ends.
3. Should people feel the effort? Add the step back.
4. How long is the way? Over a long way a strong `arrive` crosses most of the screen in two or three frames, and people miss it. Use more time, a softer curve or motion blur.

```js
const { arrive, windup, bezier } = fvEase;
const x = 100 + 700 * arrive((t - 1.2) / 0.6);   // starts at second 1.2, takes 0.6 s; before and after it stays
const mine = bezier(.3, 0, .1, 1);               // your own
```

## How it goes wrong

- **One curve for the whole film.** It is the fastest way to look like a template.
- **`arrive` on something that falls.** It brakes in the air. Use gravity.
- **Two moves on the same thing, one after the other.** It stops in the middle for no reason. Make one move, or start the second with the speed that is left (a spring does this).
- **Fading and moving with different times.** The thing is visible before it has a place, or still travels when it can be read.
- **Colour or opacity with an overshoot.** They cannot go past 1; it looks like a blink.
