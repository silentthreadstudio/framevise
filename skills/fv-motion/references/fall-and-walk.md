# A fall and a walk, in code

## A fall

A parcel is lifted a little, leaves its hook, and lands; a cup beside it jumps.

```js
const { clamp, travel, ring, squash } = fvMotion;
const G = 4200, HANG = 500, FLOOR = 1260;           // px and px/s², for a parcel 240 px high
const GO = 1.0, LIFT = 16, FALL = Math.sqrt((2 * (FLOOR - HANG + LIFT)) / G), LAND = GO + FALL;
function parcelScene(t) {
  const down = clamp(t - GO, 0, FALL), s = t - LAND, c = Math.max(0, s - 0.03);
  return {
    parcel: { x: 540, y: HANG - LIFT * travel(t, GO - 0.3, GO) + (G * down * down) / 2 },
    squash: squash(0.4 * ring(s, 2.5, 8)),           // [wide, high], from its bottom edge
    cup: { x: 800, y: FLOOR - Math.max(0, 600 * c - (G * c * c) / 2) },
    nudge: 14 * ring(s, 9.5, 11),                    // the camera, for a moment
  };
}
```

Choose `G` for your picture: `G = 2 × height ÷ time²`, from how large the thing is and how long the fall
should last. Then keep it for everything there.

## A walk

The step sets the floor, so the planted foot cannot slide.

```js
const STEP = 180, BEAT = 0.42, body = (t) => (STEP / BEAT) * t;   // draw everything at x - body(t)
const foot = (t, side) => {                          // side 0 or 1; where that foot is on the floor
  const n = t / (2 * BEAT) + side / 2, k = Math.floor(n);
  return 2 * STEP * (k - side / 2 + fvMotion.travel(n - k, 0.5, 1)) + STEP / 2;
};
```

Write your own action twice: first dead (one ease, nothing else notices), then alive.
