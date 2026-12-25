# A fall and a walk, in code

## A fall

A parcel is lifted a little, leaves its hook, and lands; a cup beside it jumps.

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
```

Choose `G` for your picture: `G = 2 × height ÷ time²`, from how large the thing is and how long the fall
should last. Then keep it for everything there.

## A walk

The step sets the floor, so the planted foot cannot slide.

```js
const STEP = 180, BEAT = 0.42, body = (t) => (STEP / BEAT) * t;   // draw everything at x - body(t)
const smooth = (u) => { const c = Math.min(1, Math.max(0, u)); return c * c * (3 - 2 * c); };
const foot = (t, side) => {                          // side 0 or 1; where that foot is on the floor
  const n = t / (2 * BEAT) + side / 2, k = Math.floor(n);
  return 2 * STEP * (k - side / 2 + smooth((n - k - 0.5) * 2)) + STEP / 2;
};
```

Write your own action twice: first dead (one ease, nothing else notices), then alive.
