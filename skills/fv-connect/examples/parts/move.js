// Seven books on a shelf are knocked, one after another, into seven houses in a street.
// LOOK: dusk, warm walls, plum shadows, lit floors, a pale moon.
const INK = "#4a2142",
  HOT = "#fff3d2",
  PALE = "#e27d60",
  MID = "#97405f",
  WHITE = "#fbd9b5",
  PAPER = "#f7c59f";
const { mix, arrive, leave, travel, fall, glide, ring } = fvMotion;
const { make, put, dot, dotAt, play, DUR } = fvPage({ ink: INK, hot: HOT });

const { box, between } = fvParts;
// 1 SHAPE: width and height as books, then as houses. The same number of each.
const SHELF = 1300;
const BOOKS = [
  [84, 380],
  [62, 450],
  [100, 350],
  [58, 500],
  [88, 410],
  [72, 470],
  [96, 370],
];
const HOUSES = [
  [152, 520],
  [104, 700],
  [150, 430],
  [98, 800],
  [146, 600],
  [122, 720],
  [152, 500],
];
const COLORS = [INK, MID, PALE, INK, WHITE, MID, INK];
const row = (sizes, left, gap) =>
  sizes.map(([w, h], i) => {
    const x = left + sizes.slice(0, i).reduce((sum, s) => sum + s[0] + gap, 0) + w / 2;
    return [x, w, h];
  });
const from = row(BOOKS, 330, 4),
  to = row(HOUSES, 58, 7);
const ball = dot();
const nodes = from.map((_, i) => ({
  body: make("path", {
    fill: COLORS[i],
    stroke: COLORS[i],
    "stroke-width": 8,
    "stroke-linejoin": "round",
  }),
  bands: [0, 1, 2].map(() =>
    make("path", { fill: COLORS[i] === INK ? PAPER : COLORS[i] === MID ? WHITE : INK }),
  ),
}));
const front = dot();
const ribbon = make("path", { fill: INK });
const shelf = make("path", { fill: INK });
const hooks = [0, 1].map(() => make("path", { fill: INK }));
// 3 TIMES: the knock, the end.
const HIT = 1.2,
  OUT = 3.35;
const LAND = 0.46;
play((t) => {
  const sink = (i) => 1900 * leave(t, OUT + 0.025 * i, DUR - 0.16 + 0.02 * i);
  from.forEach(([x, w, h], i) => {
    // 2 PATH: the knock goes along the row; each stands up out of its place a moment after its neighbour.
    const wait = HIT + 0.055 * i;
    const u = travel(t, wait + 0.1, wait + 0.85) + 0.045 * ring(t - wait - 0.75, 1.8, 4);
    const [hx, hw, hh] = to[i];
    const jolt = 9 * ring(t - wait, 3.2, 7);
    const push = 860 * (1 - arrive(t, 0, 0.5 + 0.02 * i));
    const lift = sink(i);
    const a = box(x, SHELF - h / 2, w - 8, h - 8),
      b = box(hx, SHELF - hh / 2, hw - 8, hh - 8);
    a.turn = jolt;
    const part = between(a, b, u);
    part.y += lift;
    part.x += push;
    put(nodes[i].body, { d: fvParts.draw(part), opacity: 1 });
    nodes[i].bands.forEach((node, k) => {
      const ba = box(x, SHELF - h + [44, 66, h - 60][k], w - 22, [12, 12, 26][k]);
      const bb = box(hx, SHELF - hh + 62 + 88 * k, hw - 44, 34);
      ba.turn = jolt;
      const band = between(ba, bb, u);
      band.y += lift;
      band.x += push;
      put(node, { d: fvParts.draw(band), opacity: 1 });
    });
    if (i === 3) {
      const r = between(box(x + 10, SHELF - h - 14, 12, 40), box(hx, SHELF - hh - 60, 9, 128), u);
      r.y += lift;
      r.x += push;
      put(ribbon, { d: fvParts.draw(r), opacity: 1 });
    }
  });
  const wide = travel(t, HIT + 0.1, HIT + 0.95),
    on = arrive(t, 0, 0.35),
    end = 1 - travel(t, OUT + 0.15, DUR - 0.05);
  put(shelf, {
    d: fvParts.draw(
      between(box(540, SHELF + 11, 960 * on, 22), box(540, SHELF + 11, 1120 * end, 22), wide),
    ),
    opacity: on * end > 0.01 ? 1 : 0,
  });
  hooks.forEach((node, i) => {
    const h = between(
      box(220 + 640 * i, SHELF + 22 + 45 * on, 22, 90 * on),
      box(270 + 540 * i, SHELF + 110, 14 * end, 240 * end),
      wide,
    );
    if (wide > 0) h.turn = 90 * wide;
    put(node, { d: fvParts.draw(h), opacity: on * end > 0.01 ? 1 : 0 });
  });
  // The dot lands on the shelf, winds back, rolls into the first book, and is thrown up: the moon.
  let x,
    y,
    r = 34,
    press = 0;
  const floor = SHELF - 34;
  if (t < LAND) {
    // one hop, from the middle to the end of the shelf
    x = glide(t, [0, 540, 0], [LAND, 110, -560]);
    y = 960 - 260 * t + ((floor - 960 + 260 * LAND) * t * t) / LAND ** 2;
  } else if (t < HIT) {
    x = t < 0.8 ? glide(t, [LAND, 110, -300], [0.8, 66, 0]) : 66 + (298 - 66) * fall(t, 0.8, HIT);
    y = floor;
    press = 0.26 * Math.exp(-9 * (t - LAND)) * Math.cos(17 * (t - LAND));
    y += 34 * Math.max(0, press);
  } else {
    x = glide(t, [HIT, 298, -260], [HIT + 0.95, 220, 0]);
    y = glide(t, [HIT, floor, -1500], [HIT + 0.95, 560, 0]);
    r = 34 + 56 * travel(t, HIT + 0.3, HIT + 1.1);
  }
  if (t > OUT) {
    x = glide(t, [OUT, 220, 0], [DUR, 540, 0]);
    y = glide(t, [OUT, 560, 0], [DUR, 960, 0]);
    r = mix(90, 60, travel(t, OUT, DUR));
  }
  dotAt(ball, x, y, r, press);
  dotAt(front, x, y, t < HIT + 0.25 ? r : 0, press); // thrown from in front, it goes behind
});
