// The dot is the seed. One blade is plucked, and the others follow it round.
// 1 SHAPE: one good part, lying to the right, its foot at 0, 0. 2 PATH: the numbers in fan().
// LOOK: fire colours on dark plum, thin gaps instead of outlines.
const INK = "#e8743b",
  HOT = "#fff1d6",
  SECOND = "#f7b267",
  PAPER = "#2b1636";
const { mix, leave, travel, spring } = fvMotion;
const { make, put, dot, dotAt, play, DUR } = fvPage({ ink: INK, hot: HOT });

const N = 24;
const group = make("g");
const blade = "M0 0C110 -78 300 -70 400 0C300 26 110 22 0 0Z";
const copies = Array.from({ length: N }, () => 0);
for (let i = N - 1; i >= 0; i -= 1)
  copies[i] = make(
    "path",
    {
      d: blade,
      fill: i % 2 ? INK : SECOND,
      stroke: PAPER,
      "stroke-width": 7,
      "vector-effect": "non-scaling-stroke",
    },
    group,
  );
const ball = dot();
// 3 TIMES: the first alone, then the rest, then shut.
const GO = 0.75,
  SHUT = 3.0;
play((t) => {
  const first = spring(t - 0.12, 2, 0.5) * (1 - leave(t, DUR - 0.4, DUR - 0.12));
  const wind = -22 * travel(t, 0.3, GO - 0.04) + 22 * spring(t - GO + 0.04, 2.2, 0.4);
  const shell = travel(t, 1.95, 2.65);
  const fan = fvRepeat.fan(
    N,
    (i) =>
      spring(t - GO - 0.026 * i, 1.4, 0.78) *
      (1 - travel(t, SHUT + 0.012 * (N - i), SHUT + 0.42 + 0.004 * (N - i))),
    {
      step: 15,
      shrink: mix(1, 0.925, shell),
      out: 26,
      grow: mix(0, 0.8, shell),
      start: -90 + wind + mix(0, -40, shell),
    },
  );
  put(group, {
    transform: `translate(540 ${960 + 40 * shell * (1 - travel(t, SHUT, SHUT + 0.4))}) scale(${first.toFixed(4)})`,
  });
  fan.forEach((c, i) => {
    put(copies[i], { transform: c.transform });
  });
  dotAt(
    ball,
    540,
    960 + 40 * shell * (1 - travel(t, SHUT, SHUT + 0.4)),
    34 + 26 * spring(t - GO, 1.6, 0.4) * (1 - travel(t, SHUT, DUR)),
  );
});
