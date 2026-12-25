---
name: fv-camera
description: Gives a framevise film a camera that behaves as if a person held it, following late, arriving, coming closer for a reason and revealing by a change of viewpoint, and one camera for several panels or for a real screen. Use when a scene has a world larger than the frame, when planning views, or when a camera move feels mechanical. Not for joins between things or for focus and light.
license: Apache-2.0
metadata:
  version: 0.2.0
---

# A camera with a person behind it

The camera is the viewer's attention. If it moves like a machine, nobody is telling the story.

## Rules

1. **The camera has an operator.** He follows late, goes a little past, and corrects. A camera locked to
   its subject cancels the movement: the subject seems to stand still.
2. **It must move for a reason:** to reveal, to follow, to come closer to a decision. For each move write
   "to see (what)?" No answer: take the move out.
3. **Arrive, then keep creeping in,** about 1.2 % closer each second. A frozen picture seems broken. In a
   story's full stop the camera nearly stops too. A creep does not cure a dull scene.
4. **A reveal is a change of viewpoint, not a cut.** The thing was there all the time; now it is seen. In
   a film that worked: a swing to the side in 3.5 s, the lens going from 42° to 1.6°, so that depth went
   flat and a hidden shape could be read. The size arrived 0.5 s before the turn ended.
5. **Zoom must go in ratios, not in sizes.** From 1 to 2 looks the same as from 2 to 4. Even steps in size
   rush at one end.
6. **Lead a moving object** when the viewer must see where it goes; **trail it** when the viewer must fear
   for it. Following a pen: look 0.2 s ahead.
7. **Change the framing size.** Near is for a decision, far is for a place.

## One camera for several panels

A picture may hold a flat map, a card, a list and a 3D thing. Give them **one** camera, or they slide
over each other like stickers. Every panel has a place in one world, and every point goes through the
same function; a line that joins two panels takes its ends from the panels' own points, so it stays
stuck to both. Draw the far ones first.

```js
const cam = (t) => ({ x: 0, y: 0, z: -1500, turn: 0.35 * Math.sin(0.5 * t), lens: 1500 });
const see = ([x, y, z], t) => {                      // world to screen, and how large there
  const c = cam(t), cos = Math.cos(c.turn), sin = Math.sin(c.turn);
  const across = x * cos - z * sin, away = x * sin + z * cos, k = c.lens / (away - c.z);
  return { x: 540 + (across - c.x) * k, y: 960 + (y - c.y) * k, k, away };
};
const panels = [{ name: "map", at: [-300, 0, 200] }, { name: "card", at: [260, -80, -150] }];
const order = (t) => [...panels].sort((a, b) => see(b.at, t).away - see(a.at, t).away);  // far first
```

A flat panel turned in space is no longer a rectangle: put its four corners through `see`.

## A real screen

A recording of an app needs a calm camera. Wait 0.05 to 0.35 s after the hand sets off, then take 0.85 to
1.1 s. Let the part that matters fill about 78 % of the frame. Never go closer than the recording's own
pixels: past 1 to 1 it is soft. Stay while the hand works in one place.

## Do this

A lantern is carried along a path, and stops. The operator is an average of where it was, with a
spring's own weights, so no frame needs the one before.

```js
const smooth = (u) => { const c = Math.min(1, Math.max(0, u)); return c * c * (3 - 2 * c); };
const lantern = (t) => [1500 * smooth((t - 0.8) / 3), 600 - 120 * smooth((t - 1.6) / 1.8)];   // world px
const W = 7, Z = 0.7, LATE = 0.2, DT = 1 / 240, turn = W * Math.sqrt(1 - Z ** 2);  // speed, damping ratio
const weight = Array.from({ length: 360 }, (_, k) => Math.exp(-Z * W * k * DT) * Math.sin(turn * k * DT));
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
const onScreen = ([x, y], c, w = 1080, h = 1920) => [w / 2 + (x - c.x) * c.zoom, h / 2 + (y - c.y) * c.zoom];
```

A calm operator is softer and later (`W` down, `LATE` up), a frightened one quicker. The delay is about
`LATE + 2 × Z ÷ W`, here 0.4 s, and **the subject runs ahead by its speed times that delay**: a fall at
2,500 px a second is 1,000 px ahead, out of the frame. For a fast fall try `W = 18`, `LATE = 0.03`, and aim
between the thing and its landing. A heavy landing shakes the camera by `e^(−11t)·sin(62t)`. Framing is
movement: it lives in `move.js`.

## How to see that it went wrong

- **Print subject and camera speed side by side.** They start and stop in the same frame: a machine.
- **Divide each frame's zoom by the one before.** A ratio that leaps near the end is a rush.
- **While a text is up to be read,** the camera should hardly move.
- **Look at the edges in a strip, at the fastest moment.** Is the subject out, or its goal in too late?
- **A number changes and the picture does not:** go closer, until the change itself is seen.
- **An interface floats in the dark:** give it a real place, and one camera that travels.

**Tell the user:** "The camera follows about 0.4 s late and settles. I have not seen it at speed.
Did you notice the camera, or the lantern?" Use your own delay and subject.
