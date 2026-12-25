// A slack rope is pulled tight just in time. A ball comes flying, sinks in, is thrown, and again.
// LOOK: mustard, brown rope, a white ball; big and simple.
const INK = "#3a1f14",
  HOT = "#fffaf0";
const { mix, travel, spring, leave } = fvMotion;
const { make, put, stroke, dot, dotAt, play } = fvPage({ ink: INK, hot: HOT });

// 1 SHAPE: the ball, and the rope's two ends when tight; ROPE is its length, a little over 940.
const R = 58,
  WIRE = 24,
  ENDS = [70, 1010],
  LEVEL = 1240,
  ROPE = 990;
// 2 PATH: where the ball comes in and how fast. All after it is worked out: it never waits in the air.
const G = 3000,
  IN = { x: -80, y: 930, across: 350, up: 1330 },
  KEEP = [0.86, 0.8],
  SINK = [165, 125];
// 3 TIMES: the rope must be tight before the ball is there (HIT, worked out: 1.06 s).
const TIGHT = 0.72;

const REST = LEVEL - R - WIRE / 2; // the ball's middle on the rope
const HIT = (IN.up + Math.sqrt(IN.up ** 2 + 2 * G * (REST - IN.y))) / G;
// Each touch: when, how fast, how long it is held. The hold follows from the speed.
const touches = [];
for (let k = 0, at = HIT, v = G * HIT - IN.up; k < 2; k += 1) {
  const held = (Math.PI * SINK[k]) / v,
    off = at + held,
    away = v * KEEP[k];
  touches.push({ at, off, deep: SINK[k], away });
  at = off + (2 * away) / G;
  v = away;
}
const SLACK = touches[1].off + 0.28; // the ends give way when it has gone
const xAt = (t) => IN.x + IN.across * t;
const share = (x) => (x - ENDS[0]) / (ENDS[1] - ENDS[0]);

const rope = stroke(WIRE);
const pins = [0, 1].map(() => make("circle", { fill: INK }));
const ball = dot();

play((t) => {
  const wide = travel(t, 0.02, TIGHT),
    out = leave(t, SLACK, SLACK + 0.55);
  const ends = [
    [mix(300, ENDS[0], wide), LEVEL],
    [mix(780, ENDS[1], wide), LEVEL],
  ];
  let y = IN.y - IN.up * t + (G * t * t) / 2,
    press = 0;
  const pushed = []; // what moves the rope sideways
  touches.forEach(({ at, off, deep, away }) => {
    const u = share(xAt((at + off) / 2)),
      s = t - off;
    if (t >= at && t < off) {
      const down = Math.sin((Math.PI * (t - at)) / (off - at));
      y = REST + deep * down;
      press = 0.16 * down;
      const here = share(xAt(t));
      pushed.push((v) => deep * down * fvString.press(v, here));
    } else if (s >= 0) {
      y = REST - away * s + (G * s * s) / 2;
      pushed.push(
        (v) =>
          -95 * fvString.strike(v, s, { at: u, hz: 4.6, loss: 2.4 }) * Math.max(0, 1 - s / 1.3),
      );
    }
  });
  // Pulled tight, it sings once before the ball comes.
  const hung = t < TIGHT;
  if (!hung)
    pushed.push(
      (v) => 30 * fvString.strike(v, t - TIGHT, { at: 0.5, hz: 5, loss: 7 }) * (t < HIT ? 1 : 0),
    );
  ends.forEach((p, i) => {
    p[1] += 1100 * out;
    p[0] += (i ? -1 : 1) * 130 * out;
  });
  put(rope, {
    d:
      hung || out > 0
        ? fvString.hang(ends[0], ends[1], Math.max(944, mix(ROPE + 60, 940, travel(t, 0, TIGHT))))
        : fvString.tight(ends[0], ends[1], (v) => pushed.reduce((sum, f) => sum + f(v), 0)),
  });
  pins.forEach((pin, i) => {
    put(pin, { cx: ends[i][0], cy: ends[i][1], r: 34 * spring(t + 0.25, 2, 0.6) });
  });
  dotAt(ball, xAt(t), y + R * press, R, press);
});
