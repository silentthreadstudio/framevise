// A shaky radio. The dot turns as its knob; with the click every line springs straight.
// 1 SHAPE: groups of strokes, each with its own seed.
// LOOK: a blueprint: white line on blue, one yellow knob.
const INK = "#f2f7fb",
  HOT = "#ffcf33",
  PALE = "#3f78b5",
  WHITE = "#2a5f9b",
  NIGHT = "#1b4a80";
const { mix, span, arrive, travel, glide, spring } = fvMotion;
const { make, put, stroke, dot, dotAt, play, DUR } = fvPage({ ink: INK, hot: HOT });

const S = [
  [fvPencil.box(180, 800, 720, 460), 3],
  [fvPencil.circle(400, 1030, 150), 5],
  [fvPencil.circle(400, 1030, 60), 9],
  [fvPencil.box(610, 870, 230, 74), 12],
  [
    [
      [
        [690, 870],
        [690, 944],
      ],
    ],
    15,
  ],
  [fvPencil.circle(720, 1120, 78), 21],
  [
    [
      [
        [770, 800],
        [930, 560],
      ],
    ],
    26,
  ],
  [
    [
      [
        [260, 1260],
        [240, 1310],
      ],
      [
        [820, 1260],
        [840, 1310],
      ],
    ],
    31,
  ],
];
// 3 TIMES: the click is the decision; hold the sketch before it.
const CLICK = 2.0,
  OUT = 3.6;
const clip = make("clipPath", { id: "body" });
const bloom = make("circle", { cx: 720, cy: 1120 }, clip);
const paint = make("g", { "clip-path": "url(#body)" });
make("rect", { x: 180, y: 800, width: 720, height: 460, fill: WHITE }, paint);
make("circle", { cx: 400, cy: 1030, r: 150, fill: PALE }, paint);
make("circle", { cx: 400, cy: 1030, r: 60, fill: NIGHT }, paint);
make("rect", { x: 610, y: 870, width: 230, height: 74, fill: PALE }, paint);
make("circle", { cx: 720, cy: 1120, r: 78, fill: PALE }, paint);
// 2 PATH: the order of drawing is the order of the list.
const lines = S.map(() => {
  const p = stroke(5);
  put(p, { pathLength: 1 });
  return p;
});
const needle = stroke(10);
const waves = [0, 1, 2].map(() => stroke(12));
const ball = dot();
const mark = stroke(9, NIGHT);
play((t) => {
  S.forEach(([strokes, seed], i) => {
    const shake = 1 - spring(t - CLICK - 0.02 - 0.035 * i, 3.4, 0.24);
    const on = travel(t, 0.2 + 0.13 * i, 0.75 + 0.15 * i);
    const off = travel(t, OUT + 0.02 * i, OUT + 0.36);
    put(lines[i], {
      d: fvPencil.sketch(strokes, { seed, shake, size: 10 }),
      "stroke-dasharray": `${Math.max(0, on - off).toFixed(4)} 2`,
      "stroke-dashoffset": -off,
      "stroke-width": mix(5, 9, arrive(t, CLICK, CLICK + 0.4)),
      opacity: on > 0.002 && off < 0.998 ? 1 : 0,
    });
  });
  put(bloom, {
    r: 760 * travel(t, CLICK + 0.05, CLICK + 0.6) * (1 - travel(t, OUT - 0.1, OUT + 0.3)),
  });
  const tune = 630 + 190 * spring(t - CLICK - 0.1, 1.6, 0.4);
  put(needle, { d: `M${tune} 880L${tune} 934`, opacity: t > CLICK && t < OUT ? 1 : 0 });
  waves.forEach((w, i) => {
    const u = span(t, CLICK + 0.35 + 0.16 * i, CLICK + 1.25 + 0.16 * i);
    const r = 26 + 124 * arrive(u, 0, 1);
    put(w, {
      d: `M${930 - r * 0.7} ${540 - r * 0.7}A${r} ${r} 0 0 1 ${930 + r * 0.7} ${540 - r * 0.7}`,
      "stroke-width": 12 * (1 - u),
      opacity: u > 0 && u < 1 ? 1 : 0,
    });
  });
  // The dot falls into place, waits, winds back a little and clicks round.
  const y =
    t < 0.28
      ? glide(t, [0, 1120, 700], [0.28, 1120, -300])
      : t < 0.42
        ? glide(t, [0.28, 1120, -300], [0.42, 1120, 0])
        : 1120;
  const turn =
    -24 * travel(t, CLICK - 0.4, CLICK - 0.12) + (24 + 130) * spring(t - CLICK + 0.06, 4, 0.5);
  const x = glide(t, [OUT + 0.18, 720, 0], [DUR, 540, 0]);
  const yy = t < OUT + 0.18 ? y : glide(t, [OUT + 0.18, 1120, 0], [DUR, 960, 0]);
  const r = 26 + 22 * spring(t - 0.3, 2.2, 0.5) - 14 * travel(t, OUT, DUR);
  dotAt(ball, x, yy, r);
  const a = ((turn - 90) * Math.PI) / 180;
  const shown = spring(t - 0.5, 2, 0.6) * (1 - travel(t, OUT - 0.2, OUT));
  put(mark, {
    d: `M${x + Math.cos(a) * 14 * shown} ${yy + Math.sin(a) * 14 * shown}L${x + Math.cos(a) * 34 * shown} ${yy + Math.sin(a) * 34 * shown}`,
    opacity: shown > 0.02 ? 1 : 0,
  });
});
