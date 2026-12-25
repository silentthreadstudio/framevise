---
name: fv-camera
description: Gives a framevise film a camera that behaves as if a person held it, following late, arriving, coming closer for a reason and revealing by a change of viewpoint. Use when a scene has a world larger than the frame, when planning views, or when a camera move feels mechanical. Not for joins between things or for focus and light.
license: Apache-2.0
metadata:
  version: 0.1.0
---

# A camera with a person behind it

The camera is the viewer's attention. If it moves like a machine, nobody is telling the story.

**Marks.** These rules come from one person's films. CONFIRMED: he said it. PROPOSED: films he
approved do it, and the rule is our reading of why. TO TEST: no approved film proves it. *Craft*:
use it for anyone. *Taste*: offer it, and let the user choose. Advice with no mark is ours and
untested. A number is one case that worked, in a picture 1080 px wide: take the reason, and work out
your own number.

## Rules

1. **The camera has an operator.** PROPOSED, craft for film-like scenes. He follows late, goes a
   little past, and corrects. A camera locked to its subject cancels the movement: the subject seems
   to stand still. Worked, for a pointer that behaved like a nervous animal: he saw it 0.22 s late,
   through a spring of 7.5, damping 0.72.
2. **Move for a reason:** to reveal, to follow, to come closer to a decision. PROPOSED, craft. A
   move with no reason makes the viewer look for something that is not there.
3. **Arrive, then keep creeping in.** PROPOSED, craft. Never wander, and never freeze by accident: a
   frozen picture seems to have broken. Worked: 1.2 % closer each second after each arrival. In a
   story's full stop the camera nearly stops too, or the stop is not felt.
4. **A reveal is a change of viewpoint, not a cut.** PROPOSED, craft. The viewer sees that the thing
   was there all the time, so the meaning changes and not the facts. Worked: a swing to the side in
   3.5 s, while the lens went from 42° to 1.6°, so that depth went flat and a hidden shape could be
   read.
5. **Zoom in ratios, not in sizes.** PROPOSED, craft. From 1 to 2 looks the same as from 2 to 4.
   Even steps in size rush at one end; even steps in ratio feel even.
6. **Lead a moving object** when the viewer must see where it goes; **trail it** when the viewer
   must fear for it. PROPOSED, craft. Empty space ahead is a promise; empty space behind is a
   threat.
7. **Change the framing size.** PROPOSED, craft. One distance for a whole film is dull, however good
   each picture is. Near is for a decision, far is for a place.

**Other cases.** A tour of small charts: moves of 0.19 to 0.44 s, pulling out slightly in the middle
of each, so that the way was seen. Following a pen: an average of its places over 0.72 s, looking
0.2 s ahead, because the viewer wants to know where the line goes. A heavy landing: a shake that
dies as `e^(−11t)·sin(62t)`. Life in the hand: a drift of 0.42 % of the picture's height.

**A creep is not a cure for a dull scene.** A slow zoom that hides that nothing happens is the sign
of a web page. It follows an arrival that had a reason.

## What failed, and what cured it

| Fault | What the viewer feels | Cure |
|---|---|---|
| Fine footage with camera effects and no idea | bad, wrong | stop. Later, footage held together by joins did work |
| A number changes and the picture does not | they wait | go closer, until the change itself is seen |
| An interface floating in the dark | something is missing | real places, and one camera travelling between them |

## Do this

A lantern is carried along a path, and stops. A late operator follows. This needs no memory of the
frame before: he is an average of where the lantern was, with a spring's own weights.

```js
const smooth = (u) => { const c = Math.min(1, Math.max(0, u)); return c * c * (3 - 2 * c); };
const lantern = (t) => [1500 * smooth((t - 0.8) / 3), 600 - 120 * smooth((t - 1.6) / 1.8)];   // world px
const STIFF = 7, DAMP = 0.7, LATE = 0.2, DT = 1 / 240, turn = STIFF * Math.sqrt(1 - DAMP ** 2);
const weight = Array.from({ length: 360 }, (_, k) => Math.exp(-DAMP * STIFF * k * DT) * Math.sin(turn * k * DT));
const total = weight.reduce((a, b) => a + b, 0);
const operator = (t) => weight.reduce(([x, y], w, k) => {
  const p = lantern(t - LATE - k * DT);                        // make LATE negative to look ahead
  return [x + (p[0] * w) / total, y + (p[1] * w) / total];
}, [0, 0]);
const NEAR = 3.9, zoom = (t) => 1.1 * (1.9 / 1.1) ** smooth((t - NEAR) / 1.4)    // even in ratio
  * 1.012 ** Math.max(0, t - NEAR - 1.4);                      // then it keeps creeping in
const sway = (t, k) => 3 * Math.sin(1.3 * t + k) + 2 * Math.sin(3.1 * t + 3 * k);          // px: a hand
function camera(t) {
  const [x, y] = operator(t);
  return { x: x + sway(t, 1), y: y + sway(t, 4), zoom: zoom(t) };
}
const onScreen = ([x, y], c, w = 1080, h = 1350) => [w / 2 + (x - c.x) * c.zoom, h / 2 + (y - c.y) * c.zoom];
```

How to choose: a calm operator is softer and later (`STIFF` down, `LATE` up), a frightened one
quicker. The delay in seconds is about `LATE + 2 × DAMP ÷ STIFF`, here 0.4 s. **The subject runs
ahead by its speed times that delay.** A walk loses little; a fall at 2,500 px a second is 1,000 px
ahead, out of the frame. For a fast fall take a quick operator (`STIFF = 18`, `LATE = 0.03`: 0.11 s)
and aim between the thing and the place where it will land. TO TEST: one session's film did so.

Then write one follow and one reveal for your own film. For each move write "to see (what)?" If you
have no answer, take the move out. Framing is movement: it lives in `move.js`.

## How to see that it went wrong

- **Print subject and camera speed side by side.** They start and stop in the same frame: a machine.
- **Divide each frame's zoom by the one before.** A ratio that leaps near the end is a rush.
- **While a text is up to be read, the camera's move should be almost nothing.**
- **Look at the edges in a strip, at the fastest moment.** Is the subject out, or its goal in too
  late?
- **You notice the camera, but cannot say what it was looking for.** Take the move out.

**Tell the user:** "The camera follows about 0.4 s late and settles. I have not seen it at speed.
Did you notice the camera, or the lantern?" Use your own delay and subject.
