// The dot grows into a body and swims. The lines give way before it and close behind it.
// 1 SHAPE: how many lines and how thick. Few and thick: many thin ones flicker (see the reference).
// LOOK: deep sea green, thick gold lines, a pale body.
const INK = "#f3c969",
  HOT = "#f2f0e6";
const { travel, glide, spring } = fvMotion;
const { put, stroke, dot, dotAt, play, DUR } = fvPage({ ink: INK, hot: HOT });

const LINES = 27;
const lines = Array.from({ length: LINES }, () => stroke(17));
const ball = dot();
// 3 TIMES: `glide` below holds when; here is when it ends.
const OUT = 3.4;
// 2 PATH: where the body swims.
const place = (t) => {
  const r = 34 + 116 * spring(t - 0.55, 1.3, 0.4) - 116 * travel(t, OUT - 0.1, DUR - 0.05);
  let x = glide(t, [1.0, 540, 0], [1.75, 330, 0]),
    y = glide(t, [1.0, 960, 0], [1.75, 700, 0]);
  if (t > 1.75) {
    x = glide(t, [1.75, 330, 0], [2.65, 700, 0]);
    y = glide(t, [1.75, 700, 0], [2.65, 1290, 0]);
  }
  if (t > 2.75) {
    x = glide(t, [2.75, 700, 0], [DUR, 502, 0]);
    y = glide(t, [2.75, 1290, 0], [DUR, 640, 0]);
  }
  return { x, y, r };
};
// Lines are pushed only by what has grown past the small dot, so they start flat.
const body = (t) => {
  const p = place(t);
  return {
    ...p,
    r:
      Math.max(0, p.r - 12) * travel(t, 0.3, 0.7) * (1 - travel(t, OUT + 0.1, DUR - 0.1)) +
      14 * travel(t, 0.3, 0.7) * (1 - travel(t, OUT + 0.1, DUR - 0.1)),
  };
};
play((t) => {
  const now = body(t);
  lines.forEach((path, i) => {
    const y = 270 + i * 53;
    const come = travel(t, 0.05 + 0.012 * i, 0.55 + 0.012 * i),
      go = travel(t, OUT + 0.006 * i, DUR - 0.15 + 0.003 * i);
    put(path, {
      d: fvField.line(y, now, { from: -20, to: 1100 }),
      "stroke-dasharray": "1600 5000",
      "stroke-dashoffset": 1600 * (1 - come) - 1800 * go,
      opacity: come > 0.001 && go < 0.999 ? 1 : 0,
    });
  });
  const p = place(t);
  dotAt(ball, p.x, p.y, p.r);
});
