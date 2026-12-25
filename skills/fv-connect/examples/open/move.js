// A switch is pushed over. The same dark shape opens and is the night; its knob is the moon.
// LOOK: flat night picture in a card, no outlines.
const INK = "#14213d",
  HOT = "#f2542d",
  PALE = "#bccbd4",
  WHITE = "#ffffff";
const { mix, span, leave, travel, glide, spring, chance } = fvMotion;
const { make, put, dot, dotAt, play, DUR } = fvPage({ ink: INK, hot: HOT });

const shell = make("rect", { fill: INK });
const cut = make("clipPath", { id: "cut" });
const hole = make("rect", {}, cut);
const inside = make("g", { "clip-path": "url(#cut)" });
const stars = Array.from({ length: 34 }, (_, i) =>
  make("circle", { fill: WHITE, cx: 120 + 840 * chance(i), cy: 420 + 640 * chance(i, 1) }, inside),
);
// 1 SHAPE: what is inside. Everything in the group `inside` is cut by the frame.
const far = make("path", { fill: "#3b5173" }, inside),
  near = make("path", { fill: PALE }, inside);
const home = make(
  "path",
  { fill: INK, d: "M640 1292L640 1210L700 1160L760 1210L760 1292Z" },
  inside,
);
const lamp = make("rect", { x: 686, y: 1226, width: 28, height: 34, fill: WHITE }, inside);
const ball = dot();
// 3 TIMES: pushed, open, shut.
const PUSH = 0.62,
  OPEN = 0.86,
  OUT = 3.05;
play((t) => {
  const born = spring(t - 0.05, 2.4, 0.55);
  const shut = travel(t, OUT, DUR - 0.1);
  const across = spring(t - OPEN, 1.35, 0.62),
    down = spring(t - OPEN - 0.11, 1.25, 0.6); // the height answers later
  const nudge = 16 * travel(t, PUSH, OPEN) * (1 - spring(t - OPEN, 3, 0.5));
  // 2 PATH: from which size to which size, and round which middle.
  const w = mix(mix(270 * born, 900, across), 40, shut),
    h = mix(mix(140 * born, 1060, down), 40, shut);
  const cx = mix(mix(475, 540, born) + nudge, 540, across),
    cy = mix(960, 940, down);
  const x = mix(cx, 150, shut),
    y = mix(cy, 520, shut);
  const round = Math.min(w / 2, h / 2, mix(70, 46, travel(t, OPEN, OPEN + 0.6)) + 40 * shut);
  const frame = {
    x: x - w / 2,
    y: y - h / 2,
    width: Math.max(0, w),
    height: Math.max(0, h),
    rx: Math.max(0, round),
  };
  put(shell, { ...frame, opacity: born > 0.02 && shut < 0.985 ? 1 : 0 });
  put(hole, frame);
  stars.forEach((s, i) => {
    put(s, {
      r: Math.max(
        0,
        (3 + 5 * chance(i, 2)) *
          spring(t - OPEN - 0.45 - 0.35 * chance(i, 3), 2.2, 0.45) *
          (1 + 0.25 * Math.sin(3 * t + i)),
      ),
    });
  });
  const up = (late) => 620 * (1 - spring(t - OPEN - late, 1.1, 0.6)) + 700 * shut;
  const a = up(0.18),
    b = up(0.32);
  put(far, {
    d: `M60 ${1190 + a}L300 ${930 + a}L470 ${1110 + a}L700 ${880 + a}L1020 ${1180 + a}V2400H60Z`,
  });
  put(near, {
    d: `M60 ${1330 + b}C260 ${1180 + b} 420 ${1300 + b} 620 ${1290 + b}S900 ${1240 + b} 1020 ${1300 + b}V2400H60Z`,
  });
  put(home, { transform: `translate(0 ${b})` });
  put(lamp, { transform: `translate(0 ${b})`, opacity: t > OPEN + 1.05 ? 1 : 0 });
  // The knob: winds back, is pushed over, and rises.
  const wind = -12 * travel(t, PUSH - 0.22, PUSH - 0.02) * (1 - span(t, PUSH, PUSH + 0.06));
  let bx = 475 + wind + 130 * leave(t, PUSH, OPEN),
    by = 960,
    r = 34 + 8 * born;
  if (t > OPEN) {
    bx = glide(t, [OPEN, 605, 500], [OPEN + 0.95, 390, 0]);
    by = glide(t, [OPEN, 960, 0], [OPEN + 0.95, 660, 0]);
    r = 42 + 56 * spring(t - OPEN - 0.1, 1.1, 0.6);
  }
  if (t > OUT) {
    bx = glide(t, [OUT, 390, 0], [DUR, 110, 0]);
    by = glide(t, [OUT, 660, 0], [DUR, 500, 0]);
    r = mix(98, 36, travel(t, OUT, DUR));
  }
  dotAt(ball, bx, by, r);
});
