// One drop becomes two, then four, and all of it comes back. The red area stays the same.
// 1 SHAPE: size of the drop. 2 PATH: how far apart.
// LOOK: one blue on pale yellow, nothing else.
const INK = "#2338a8",
  HOT = "#2338a8";
const { mix, travel, fall, spring, ring } = fvMotion;
const { make, put, play, DUR } = fvPage({ ink: INK, hot: HOT });

const R = 215,
  FAR = 440;
const groups = [0, 1].map(() => {
  const g = make("g");
  return {
    g,
    neck: make("path", { fill: HOT }, g),
    halves: [0, 1].map(() => make("ellipse", { fill: HOT }, g)),
  };
});
const across = make("path", { fill: HOT });
// 3 TIMES: one, two, back, back, hit.
const ONE = 0.95,
  TWO = 1.75,
  BACK2 = 2.75,
  BACK1 = 3.2,
  HIT = 3.55;
/** How far apart: out on a spring, a small step wider, then pulled together. */
const apart = (t, go, back, hit) => {
  if (t >= hit) return 0;
  const wind = 34 * travel(t, back - 0.28, back);
  return (
    FAR * spring(t - go, 1.35, 0.52) * (1 - fall(t, back, hit)) + wind * (1 - fall(t, back, hit))
  );
};
play((t) => {
  const size =
    60 + (R - 60) * spring(t - 0.1, 1.5, 0.5) - (R - 34) * travel(t, DUR - 0.42, DUR) + 0;
  const r0 = t > DUR - 0.42 ? mix(R, 60, travel(t, DUR - 0.42, DUR)) : size;
  const d1 = apart(t, ONE, BACK1, HIT),
    d2 = apart(t, TWO, BACK2, BACK2 + 0.35);
  // Going apart the neck holds on for long; coming together it only starts at the touch.
  const first = fvBlob.halves(r0, d1, t < BACK1 ? 425 : 2.5 * r0 * 0.71);
  const second = fvBlob.halves(first.r, d2, t < BACK2 ? 400 : 2.5 * first.r * 0.71);
  // Before it parts, the drop stretches the way it will go.
  const pre1 = 0.09 * travel(t, ONE - 0.25, ONE) * (1 - travel(t, ONE, ONE + 0.2));
  const pre2 = 0.09 * travel(t, TWO - 0.25, TWO) * (1 - travel(t, TWO, TWO + 0.2));
  const shake =
    0.16 * ring(t - ONE - 0.5, 3.4, 5) * (d2 > 3 ? 0 : 1) -
    0.16 * ring(t - TWO - 0.5, 3.4, 5) * (t < BACK2 ? 1 : 0) +
    0.2 * ring(t - BACK2 - 0.35, 3, 6) -
    0.24 * ring(t - HIT, 2.6, 5);
  const wide = 1 + pre1 - pre2 - shake;
  put(across, {
    d: d2 < 1 && first.neck ? first.neck : "M0 0",
    transform: `translate(540 960) scale(${wide.toFixed(4)} ${(1 / wide).toFixed(4)})`,
  });
  groups.forEach(({ g, neck, halves }, i) => {
    put(g, {
      transform: `translate(${540 + ((i ? 1 : -1) * d1) / 2} 960) scale(${wide.toFixed(4)} ${(1 / wide).toFixed(4)})`,
    });
    put(neck, { d: second.neck || "M0 0", transform: "rotate(90)" });
    halves.forEach((node, k) => {
      put(node, { cx: 0, cy: ((k ? 1 : -1) * d2) / 2, rx: second.r, ry: second.r });
    });
  });
});
