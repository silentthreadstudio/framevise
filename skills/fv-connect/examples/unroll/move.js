// The dot drops inside a ring and strikes its floor. The ring opens, at its own length, into the sea.
// 1 SHAPE: the length of the line, never changed. 2 PATH: the height at which it lies.
// LOOK: evening, wine red lines on apricot.
const INK = "#7a2740",
  HOT = "#e8472b";
const { mix, span, arrive, leave, travel, fall, spring, ring, chance } = fvMotion;
const { make, put, stroke, dot, dotAt, play, DUR } = fvPage({ ink: INK, hot: HOT });

const LONG = 1140,
  SEA = 1230;
const sky = make("clipPath", { id: "sky" });
make("rect", { x: 0, y: 0, width: 1080, height: SEA }, sky);
const behind = make("g", { "clip-path": "url(#sky)" });
const sun = make("ellipse", { fill: HOT }, behind);
const front = dot();
const ripples = Array.from({ length: 26 }, () => stroke(9));
const glints = Array.from({ length: 7 }, () => stroke(13, HOT));
const line = stroke(18);
// 3 TIMES: struck, gone.
const HIT = 1.15,
  OUT = 3.2;
play((t) => {
  const draw = travel(t, 0.12, 0.62);
  const bend = 1 - spring(t - HIT, 0.95, 0.44);
  const drop = leave(t, OUT, DUR - 0.12);
  const y = SEA + 22 * ring(t - HIT, 3, 6) + 900 * drop;
  const wave = (s) => 20 * ring(t - HIT - 0.7 - (s * s) / 900000, 2.2, 2.6) * Math.cos(s / 80);
  put(line, {
    d: fvUnroll.line({ x: 540, y, length: LONG, bend, wave }),
    "stroke-dasharray": t < HIT ? `${LONG * draw} 4000` : "none",
    opacity: draw > 0.004 ? 1 : 0,
  });
  const floor = SEA - 9 - 40;
  const up = 24 * travel(t, 0.45, 0.8);
  const y0 = 960 - up;
  const falling = y0 + (floor - y0) * fall(t, 0.8, HIT);
  const small = mix(60, 40, travel(t, 0.1, 0.5));
  // After the strike the dot goes under the line, and comes up behind it as the sun.
  const rise = spring(t - HIT - 0.42, 0.75, 0.6);
  const set = travel(t, OUT, DUR);
  const under = floor + 190 * span(t, HIT, HIT + 0.2);
  dotAt(front, 540, falling, t < HIT ? small : 0);
  dotAt(
    sun,
    mix(540, 475, set),
    t < HIT ? 2400 : t < HIT + 0.42 ? under + 60 : mix(mix(SEA + 160, 850, rise), 960, set),
    t < HIT ? 0 : t < HIT + 0.42 ? 40 : mix(150, 34, set),
  );
  put(behind, set > 0.02 ? { "clip-path": "none" } : { "clip-path": "url(#sky)" });
  ripples.forEach((p, i) => {
    const n = Math.floor(i / 2),
      down = SEA + 62 + 11 * n + 3.1 * n * n;
    const x = (i % 2 ? 790 : 40) + 230 * chance(i),
      long = 70 + 150 * chance(i, 1);
    const g = arrive(t, HIT + 0.55 + 0.05 * n, HIT + 1.1 + 0.05 * n);
    const drift = 22 * Math.sin(t * 2 + n * 0.9);
    put(p, {
      d: `M${x + drift - (long * g) / 2} ${down + 900 * drop}L${x + drift + (long * g) / 2} ${down + 900 * drop}`,
      opacity: g > 0.02 ? 1 : 0,
    });
  });
  glints.forEach((p, i) => {
    const g = spring(t - HIT - 0.85 - 0.06 * i, 1.8, 0.5) * (1 - travel(t, OUT - 0.1, OUT + 0.2));
    const half = Math.max(0, (128 - 15 * i) * g * (1 + 0.16 * Math.sin(t * 5 + i * 1.8)));
    const x = 540 + 12 * Math.sin(t * 2.6 + i * 2.2),
      down = SEA + 58 + 46 * i;
    put(p, { d: `M${x - half} ${down}L${x + half} ${down}`, opacity: g > 0.03 ? 1 : 0 });
  });
});
