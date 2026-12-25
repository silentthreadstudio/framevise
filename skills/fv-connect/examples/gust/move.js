// One gust. The tent's cloths are the boat's sails and the gull's wings; the ball stays on top.
// LOOK: cloth with a dark edge, three blues, one bright ball.
const INK = "#14213d",
  HOT = "#f2542d",
  WHITE = "#ffffff";
const { mix, arrive, leave, travel, fall, glide, spring, ring } = fvMotion;
const { make, put, stroke, dot, dotAt, play } = fvPage({ ink: INK, hot: HOT });

const { shape, between } = fvParts;
// 3 TIMES: see the table in references/hand-over.md. A cause always comes before its change.
const LAND = 0.55,
  GUST = 2.0,
  SAIL = 2.3,
  WAVE = 4.35,
  LIFT = 4.95,
  WINGS = 5.05;
const SOFT = "#93a9b8";

/** A cloth: corners joined by edges that belly out by `b` px, eight places on each edge. */
const cloth = (corners, belly) =>
  shape(
    corners.flatMap(([ax, ay], i) => {
      const [bx, by] = corners[(i + 1) % corners.length],
        long = Math.hypot(bx - ax, by - ay) || 1;
      return Array.from({ length: 8 }, (_, k) => {
        const u = k / 8,
          out = 4 * u * (1 - u) * belly[i];
        return [
          ax + (bx - ax) * u + ((by - ay) / long) * out,
          ay + (by - ay) * u - ((bx - ax) / long) * out,
        ];
      });
    }),
    corners[0],
  );
const plate = (corners, belly = [0, 0, 0, 0]) => {
  const q = cloth(corners, belly);
  return shape(
    q.points.map(([x, y]) => [x + q.x, y + q.y]),
    [540, corners[0][1]],
  );
};

// 1 SHAPE: the same parts three times, each drawn round x = 540. Order: tent, boat, gull.
const LEFT = [
  cloth(
    [
      [540, 720],
      [236, 1290],
      [500, 1290],
    ],
    [0, 0, 0],
  ),
  cloth(
    [
      [528, 640],
      [262, 1190],
      [520, 1190],
    ],
    [-64, 0, 0],
  ),
  cloth(
    [
      [520, 910],
      [66, 930],
      [520, 1100],
    ],
    [-112, 74, 0],
  ),
];
const RIGHT = [
  cloth(
    [
      [540, 720],
      [580, 1290],
      [844, 1290],
    ],
    [0, 0, 0],
  ),
  cloth(
    [
      [552, 620],
      [556, 1190],
      [874, 1190],
    ],
    [0, 0, 74],
  ),
  cloth(
    [
      [560, 910],
      [560, 1100],
      [1014, 930],
    ],
    [0, 74, -112],
  ),
];
const POLE = [
  plate([
    [534, 690],
    [546, 690],
    [546, 1290],
    [534, 1290],
  ]),
  plate([
    [533, 600],
    [547, 600],
    [547, 1250],
    [533, 1250],
  ]),
  plate(
    [
      [518, 870],
      [562, 870],
      [560, 1140],
      [520, 1140],
    ],
    [0, 20, 0, 20],
  ),
];
const FLOOR = [
  plate([
    [206, 1290],
    [874, 1290],
    [874, 1312],
    [206, 1312],
  ]),
  plate([
    [226, 1236],
    [884, 1236],
    [770, 1366],
    [330, 1366],
  ]),
  plate(
    [
      [520, 1120],
      [560, 1120],
      [616, 1236],
      [464, 1236],
    ],
    [0, 0, -26, 0],
  ),
];
const TOP = [676, 588, 856]; // the ball, on top each time
const ROPES = [
  [
    [540, 720],
    [120, 1296],
    [540, 720],
    [960, 1296],
  ],
  [
    [540, 604],
    [234, 1240],
    [540, 604],
    [876, 1240],
  ],
  [
    [516, 1010],
    [250, 905],
    [564, 1010],
    [830, 905],
  ],
];

const wind = [0, 1, 2, 3, 4].map(() => stroke(9, WHITE));
const clouds = [0, 1, 2, 3].map(() => make("path", { fill: WHITE }));
const thing = make("g");
const pole = make(
  "path",
  { fill: INK, stroke: INK, "stroke-width": 8, "stroke-linejoin": "round" },
  thing,
);
const left = make(
  "path",
  { fill: SOFT, stroke: INK, "stroke-width": 11, "stroke-linejoin": "round" },
  thing,
);
const right = make(
  "path",
  { fill: WHITE, stroke: INK, "stroke-width": 11, "stroke-linejoin": "round" },
  thing,
);
const floorPart = make(
  "path",
  { fill: INK, stroke: INK, "stroke-width": 12, "stroke-linejoin": "round" },
  thing,
);
const ropes = [0, 1].map(() => stroke(7, INK, thing));
const beak = make("path", { fill: INK }, thing);
const pegs = [0, 1].map(() => stroke(15));
const sea = make("path", { fill: "#3b5173" });
const line = stroke(15);
const ball = dot();

const START = { x: 682, y: 511, vx: -306, vy: 46 }; // place and speed from the page before
play((t) => {
  // First change, second change; the leading side goes first, the ropes last.
  const a = (lag) => travel(t, SAIL + lag, SAIL + lag + 0.75),
    b = (lag) => travel(t, WINGS + lag, WINGS + lag + 0.6);
  const now = (P, lag) => {
    const v = b(lag);
    return v > 0 ? between(P[1], P[2], v) : between(P[0], P[1], a(lag));
  };
  const boat = a(0),
    gull = b(0.05);

  // The water: flat ground until the gust, then waves that grow to the one that throws the boat.
  const run = Math.max(0, t - SAIL);
  const high = 26 * travel(t, SAIL, SAIL + 1.1) + 74 * travel(t, WAVE - 0.6, LIFT);
  const fallAway = 1500 * fall(t, LIFT, LIFT + 1.5);
  const ride = (x) =>
    high * Math.sin((x - 540) / 175 - 3.4 * run) +
    0.35 * high * Math.sin((x - 540) / 83 + 2.3 * run + 1);
  const came = travel(t, 0.02, 0.45);
  let d = "";
  for (let x = -40; x <= 1120; x += 20)
    d += `${d ? "L" : "M"}${mix(540, x, came)} ${(1312 - ride(x) * 1 + fallAway).toFixed(1)}`;
  put(line, { d, opacity: came > 0.01 && fallAway < 900 ? 1 : 0 });
  // The line itself gets deeper until it is the sea.
  const deep = mix(0, 1000, leave(t, SAIL - 0.05, SAIL + 0.75));
  let under = "";
  for (let x = 1120; x >= -40; x -= 20)
    under += `L${x} ${(1312 - ride(x) * Math.max(0, 1 - deep / 300) + deep + fallAway).toFixed(1)}`;
  put(sea, { d: `${d}${under}Z`, opacity: deep > 1 && fallAway < 900 ? 1 : 0 });

  // 2 PATH: the thing rides what is under it, then flies: up, and the picture goes with it.
  const heel = 7 * travel(t, GUST, SAIL + 0.4) * (1 - travel(t, LIFT, LIFT + 0.5));
  const slope = (Math.atan2(ride(430) - ride(650), 220) * 180) / Math.PI;
  const float = boat * (1 - gull);
  const s = t - LIFT;
  const beat = t < WINGS + 0.35 ? 0 : t - WINGS - 0.35;
  const flap =
    Math.sin(Math.PI * 2 * 1.5 * beat) *
    travel(t, WINGS + 0.35, WINGS + 0.6) *
    mix(1, 0.22, travel(t, 6.9, 7.7));
  const y =
    -ride(540) * float * 1 +
    glide(t, [LIFT, 0, -160], [LIFT + 1.5, 10, 0]) * (s > 0 ? 1 : 0) -
    130 * gull * (1 - travel(t, 5.6, 6.6)) -
    22 * flap * gull;
  const sway = 46 * Math.sin((t - WINGS) * 1.1) * gull;
  const tilt = heel + slope * float * 0.8 + sway * 0.1;
  const flutter = 1.6 * Math.sin(t * 7) * travel(t, 1.1, GUST) * (1 - gull);
  const rad = (tilt * Math.PI) / 180;
  put(thing, {
    transform: `translate(${sway.toFixed(2)} ${y.toFixed(2)}) rotate(${tilt.toFixed(3)} 540 1290)`,
  });

  // Putting the tent up: the pole shoots up under the ball, and the cloths fall from its top.
  const up = travel(t, 0.12, LAND),
    hang = arrive(t, LAND + 0.05, LAND + 0.55);
  const knock = 20 * ring(t - LAND, 2.6, 6);
  const part = (P, lag, node, grow, pivot) => {
    const q = now(P, lag);
    const [gx, gy] = grow;
    q.points = q.points.map(([px, py]) => [px * gx, py * gy]);
    q.y += pivot * (1 - gy);
    put(node, { d: fvParts.draw(q), opacity: gy > 0.02 ? 1 : 0 });
  };
  part(POLE, 0.06, pole, [1, up], 600);
  // Wings beat by getting narrower and dipping; the cloth in the tent shivers.
  const wing = (P, lag, node, side) => {
    const q = now(P, lag);
    const far = 1 - 0.3 * Math.max(0, flap) * gull - 0.1 * gull * Math.max(0, -flap);
    const lift = -0.42 * flap * gull;
    q.points = q.points.map(([px, py]) => [
      px * far * mix(0.05, 1, hang),
      py * hang + Math.abs(px) * lift,
    ]);
    q.turn += side * flutter;
    q.y += knock * (1 - boat);
    put(node, { d: fvParts.draw(q), opacity: hang > 0.02 ? 1 : 0 });
  };
  wing(LEFT, 0, left, 1);
  wing(RIGHT, 0.08, right, -1);
  part(FLOOR, 0.12, floorPart, [travel(t, LAND, LAND + 0.4), 1], 0);
  put(floorPart, { opacity: t > LAND + 0.02 ? 1 : 0 });

  // Ropes: pegged down, whipped loose, the boat's stays, the gull's tail.
  const tie = travel(t, 0.95, 1.3),
    snap = 60 * ring(t - GUST - 0.1, 3.4, 4);
  ropes.forEach((node, i) => {
    const u = travel(t, SAIL, SAIL + 0.7),
      v = b(0.12);
    const at = (k, m) => {
      const p = ROPES.map((r) => r[2 * i + k][m]);
      return v > 0 ? mix(p[1], p[2], v) : mix(p[0], p[1], u);
    };
    const [x0, y0, x1, y1] = [at(0, 0), at(0, 1), at(1, 0), at(1, 1)];
    const ex = mix(x0, x1, tie),
      ey = mix(y0, y1, tie) - 1.5 * Math.abs(snap) - 0.42 * flap * gull * Math.abs(x1 - 540) * v;
    const arch = -46 * v;
    put(node, {
      d: `M${x0} ${y0}Q${(x0 + ex) / 2 + snap * (i ? -1 : 1)} ${(y0 + ey) / 2 - snap + arch} ${ex} ${ey}`,
      opacity: tie > 0.02 ? 1 : 0,
      "stroke-width": mix(7, 9, v),
    });
  });
  pegs.forEach((node, i) => {
    const g = Math.max(0, t - GUST - 0.08 - 0.1 * i),
      side = i ? 1 : -1;
    const px = (i ? 960 : 120) + (i ? 90 : 190) * g,
      py = 1300 - 900 * g + 2300 * g * g,
      turn = side * 0.35 + 9 * g;
    const inn = arrive(t, 1.2, 1.35);
    put(node, {
      d: `M${px - 26 * Math.sin(turn)} ${py - 26 * Math.cos(turn)}L${px + 26 * Math.sin(turn)} ${py + 26 * Math.cos(turn)}`,
      opacity: inn > 0.1 && py < 1960 ? 1 : 0,
    });
  });

  // The ball: thrown here from the page before, it drives the pole in, and never leaves the top.
  const topY = b(0.05) > 0 ? mix(TOP[1], TOP[2], b(0.05)) : mix(TOP[0], TOP[1], a(0.06));
  const r = mix(36, 46, gull);
  const local = [0, topY + knock * (1 - boat) - 1290];
  let bx = 540 + sway + local[0] * Math.cos(rad) - local[1] * Math.sin(rad),
    by = 1290 + y + local[0] * Math.sin(rad) + local[1] * Math.cos(rad);
  if (t < LAND) {
    bx = glide(t, [0, START.x, START.vx], [LAND, 540, 0]);
    by = glide(t, [0, START.y, START.vy], [LAND, TOP[0], 330]);
  }
  dotAt(ball, bx, by, r);
  const bk = spring(t - WINGS - 0.45, 2.2, 0.5);
  put(beak, {
    d: `M${540 - 20 * bk} ${topY - 24}L540 ${topY - 40 - 56 * bk}L${540 + 20 * bk} ${topY - 24}Z`,
    opacity: bk > 0.02 ? 1 : 0,
  });

  // Wind across the picture, then clouds going down past the gull.
  wind.forEach((node, i) => {
    const s0 = GUST - 0.35 + 0.13 * i + (i > 2 ? 0.7 : 0),
      head = travel(t, s0, s0 + 0.75),
      tail = travel(t, s0 + 0.18, s0 + 0.95);
    const yy = 560 + 150 * ((i * 2) % 5);
    const at = (u) => `${-100 + 1300 * u} ${yy + 26 * Math.sin(u * 7 + i)}`;
    const many = Array.from({ length: 21 }, (_, k) => at(mix(tail, head, k / 20)));
    put(node, { d: `M${many.join("L")}`, opacity: head > tail + 0.002 ? 1 : 0 });
  });
  clouds.forEach((node, i) => {
    const down = -260 + 780 * Math.max(0, t - LIFT - 0.15 - 0.62 * i) ** 0.92;
    const cx = [190, 900, 300, 820][i],
      k = [1, 1.25, 0.8, 0.95][i];
    put(node, {
      transform: `translate(${cx} ${down}) scale(${k})`,
      d: "M-130 40A44 44 0 0 1 -112 -44A72 72 0 0 1 22 -66A54 54 0 0 1 112 -36A40 40 0 0 1 124 40Z",
      opacity: down > -250 && down < 2100 ? 1 : 0,
    });
  });
});
