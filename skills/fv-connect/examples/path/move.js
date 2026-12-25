// The dot is a marble. Its speed comes from how far it has fallen, and it leaves the ramp as a throw.
// 1 SHAPE and 2 PATH: the way of the marble's middle. The rail is worked out from it.
// LOOK: cool paper, one rail, thin legs far behind.
const INK = "#14213d",
  HOT = "#f2542d",
  PALE = "#bccbd4",
  PAPER = "#e9eef0";
const { arrive, leave, travel } = fvMotion;
const { make, put, stroke, dot, dotAt, play, DUR } = fvPage({ ink: INK, hot: HOT });

const WAY = fvPath.measure(
  "M110 500C330 560 130 1390 520 1420L600 1420A200 200 0 1 0 599.9 1420L720 1420C900 1420 1010 1300 960 1090",
);
const G = 1500,
  R = 36;
const run = fvPath.pace(WAY, fvPath.rolling(G, 500, 250));
// 3 TIMES: only the start. All else follows from G and the height.
const GO = 0.36,
  FLY = GO + run.seconds;
// The rail lies on the marble's outer side: its way, moved by its radius and half the rail.
const side = Array.from({ length: 501 }, (_, i) => {
  const p = WAY.at(i / 500),
    a = ((p.turn + 90) * Math.PI) / 180;
  return [p.x + Math.cos(a) * (R + 8), p.y + Math.sin(a) * (R + 8)];
});
const rail = fvPath.measure(side);
const line = stroke(16);
const legs = [
  [330, 1],
  [600, 0],
  [800, 1],
].map(() => stroke(10, PALE));
const ball = dot();
const hole = make("circle", { r: 9, fill: PAPER });
const end = WAY.at(1),
  tilt = (end.turn * Math.PI) / 180,
  V = run.speed(run.seconds);
play((t) => {
  const on = travel(t, 0, GO + 0.1),
    off = travel(t, FLY + 0.12, DUR - 0.1);
  put(line, { d: rail.piece(off, on) || "M0 0", opacity: on > off + 0.001 ? 1 : 0 });
  [
    [300, 1120],
    [600, 1462],
    [860, 1440],
  ].forEach(([x, y], i) => {
    const k =
      arrive(t, 0.1 + 0.08 * i, 0.5 + 0.08 * i) *
      (1 - leave(t, FLY + 0.05 + 0.1 * i, FLY + 0.5 + 0.1 * i));
    put(legs[i], { d: `M${x} 1620L${x} ${1620 - (1620 - y) * k}`, opacity: k > 0.02 ? 1 : 0 });
  });
  let { x, y } = WAY.at(run.way(t - GO));
  let turn = (run.way(t - GO) * WAY.length) / R;
  if (t > FLY) {
    const s = t - FLY;
    x = end.x + V * Math.cos(tilt) * s;
    y = end.y + V * Math.sin(tilt) * s + (G * s * s) / 2;
    turn += (V * s) / R;
  }
  dotAt(ball, x, y, R);
  const shown = travel(t, 0.1, 0.3) * (1 - travel(t, DUR - 0.3, DUR));
  put(hole, { cx: x + 18 * Math.cos(turn), cy: y + 18 * Math.sin(turn), r: 9 * shown });
});
