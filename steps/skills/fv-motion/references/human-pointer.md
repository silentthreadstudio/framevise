# A human pointer

## What it is

A pointer on a screen is a person we do not see. When it moves in one smooth curve, people feel a program. A real hand works in parts: a fast throw that falls a little short, a second small move that aims again, a last touch, a rest, and then the press.

## Use it for

A mouse, a finger, a pen, or anything a hand carries. **Not** for things that fall, bounce, are thrown and let go, or move by themselves.

## What a hand does

Measured on one person with one mouse. Examples to start from, not laws.

| | A hand | A computer curve (`travel`) |
|---|---|---|
| Fastest | after 11 to 21% of the time | in the middle |
| First throw | covers 65 to 88% of the way | all of it |
| Last tenth of the way | takes about half the time | about a quarter |
| Path | bows a little, 1 to 4% of the way | a straight line |
| At the target | falls short and adds, rarely goes past | stops dead |
| Rest before a press | about 0.1 s | none |
| Press | 0.05 to 0.09 s, and it does not move | none |
| Drag | starts 0.05 s after the press; holds 0.3 s before letting go | starts and ends at once |

## What the rests say

The rest before a click is the acting. 0.1 s is a habit. 0.25 s is "am I sure?". Longer is fear or a big decision. Pulling against something that resists is slow and comes in steps, and the end is sudden.

## How

```js
const { reach, carry, pull } = fvHand;
let p = reach(t - 1.0, [200, 900], [760, 420], { seconds: 0.8, bow: 1 });     // to the button
if (t > 1.98) p = carry(t - 1.98, [760, 420], [300, 300], { seconds: 0.9, bow: -1 }); // press at 1.92, then drag
```

`seconds` is the whole gesture, with its slow end. A real one takes 0.7 to 1.2 s; in a film, shorten the waits and keep the shape. `bow` is the side and size of the bend: 1, -1, 0.5.

**A hand in 3D:** let `reach` go from `[0, 0]` to `[1, 0]`. The first number is how far it has come, the second how much it swings to the side.

What the hand carries follows the hand, a little late, and hangs or tilts from the point where it is held. The thing under it gets darker, sinks or moves aside **before** the drop, so people see where it will go.

## How it goes wrong

- **The same numbers for every move.** Change the time, the side and the rest each time.
- **Too many small aims in a short move.** It looks nervous. Under 0.4 s use one swing that keeps its speed.
- **The pointer arrives from nowhere for each click.** It was somewhere before. Let it wait there, or let it come from what it did last.
- **It covers the thing people should see.** Hold things by an edge.
- **Clicking without an answer.** The button, the page or a sound must react on the same frame.
- **Too small.** On a phone a real pointer disappears. Make it about three times bigger, or give it a colour that nothing else has.
