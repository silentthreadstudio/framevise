// A young sunflower follows the sun, and at night turns back to wait for it.
// One number, the hour, moves everything. It runs where we look, and waits where we read.
const { clamp, arrive, leave, chance } = fvMotion;
const { curve, poses, follow, seconds } = fvKeys;
const { make, put, stroke, dot, dotAt, play, DUR } = fvPage();

// 3 TIMES: the plan. A step with words lasts as long as its words need; a step without, `run`.
// It begins and ends at the same hour of the night, so the film can go round.
const PLAN = [
  { hour: 7.8, run: 1.25 },
  { hour: 9, say: "A young sunflower follows the sun." },
  { hour: 19.8, run: 1.5 },
  { hour: 20.5, say: "At night it turns back" }, // said first, while all is slow; then it does it
  { hour: 27.6, run: 1.45 },
  { hour: 28.4, say: "and waits.", more: 0.5 }, // the line to feel gets a longer rest
];
const REST = 0.3; // everything has slowed down this long before the words come
const keys = [[0, 4.4]],
  lines = [];
let now = 0;
for (const { hour, run, say, more = 0 } of PLAN) {
  if (say) lines.push({ say, on: now + REST, off: now + REST + seconds(say) + more });
  now += say ? REST + seconds(say) + more + 0.15 : run;
  keys.push([now, hour]);
}
if (Math.abs(now - DUR) > 0.02)
  console.warn(`The plan lasts ${now.toFixed(2)} s: write that as data-duration`);
const clock = curve(keys);

// 1 SHAPE
const FOOT = { x: 540, y: 1156 },
  TALL = 520;
const night = make("g"),
  stars = Array.from({ length: 200 }, (_, i) => {
    const a = 6.283 * chance(i),
      far = 1300 * Math.sqrt(chance(i, 1));
    const [cx, cy] = [540 + far * Math.cos(a), 1110 + far * Math.sin(a)];
    return make("circle", { cx, cy, r: 3 + 5 * chance(i, 2), class: "star" }, night);
  });
const light = [1900, 1330, 930, 600, 330].map((r, i) => ({ r, node: dot(`light-${i + 1}`) }));
const sun = dot("sun");
make("path", {
  d: "M-20 1060C200 1020 420 1120 700 1094S1000 1040 1100 1060V1920H-20Z",
  class: "hill",
});
make("path", {
  d: "M-20 1186C240 1120 560 1144 760 1166S1000 1200 1100 1172V1960H-20Z",
  class: "ground",
});
make("path", { d: "M-20 1452C300 1400 620 1490 1100 1420V1960H-20Z", class: "near" });
const shade = make("path", { class: "shade" });
const stem = stroke(26, "stem");
const leaves = [0.36, 0.55].map((up, i) => ({
  up,
  side: i ? 1 : -1,
  node: make("path", { class: "leaf" }),
}));
const head = make("g");
const petals = Array.from({ length: 26 }, (_, i) =>
  make("path", { class: i % 2 ? "petal" : "petal-back" }, head),
);
for (const p of petals.filter((_, i) => i % 2)) head.appendChild(p); // these lie on top
const ring = dot("seeds", head),
  heart = dot("seeds-in", head);
const slot = make("clipPath", { id: "slot" });
make("rect", { x: 0, y: 1230, width: 1080, height: 104, class: "seeds" }, slot);
const words = make("g", { "clip-path": "url(#slot)" });
const said = lines.map(({ say }) => {
  const node = make("text", { x: 540, "text-anchor": "middle", class: "words" }, words);
  node.textContent = say;
  return node;
});

// 2 PATH
const RISE = 6,
  sunAt = (h) => {
    const a = ((h - RISE) / 12) * Math.PI;
    return { x: 540 - 440 * Math.cos(a), y: 1110 - 850 * Math.sin(a), up: Math.sin(a) };
  };
// Which way the flower looks, by the hour: -1 where the sun comes up, 1 where it goes down.
const day = curve([
  [6, -1],
  [12, 0],
  [18.4, 1],
  [20.5, 1],
  [27.2, -1],
]);
const turned = (t) => day(clock(t));
// Small acting, by hand: it sinks when the light goes, and lifts when the light comes.
const dusk = lines[1].on,
  dawn = 0.62;
const act = poses([
  [0, { sink: 1, open: 0.8 }],
  [dawn - 0.3, { sink: 1, open: 0.8 }],
  [dawn - 0.1, { sink: 1.25 }], // down a little first
  [dawn + 0.3, { sink: -0.25, open: 1.06 }],
  [dawn + 0.6, { sink: 0, open: 1 }],
  [dusk - 0.5, { sink: 0, open: 1 }],
  [dusk + 0.5, { sink: 1, open: 0.8 }],
]);
/** A slow wave that comes home with the film: `n` whole turns in all of it. */
const wave = (t, n, i = 0) => Math.sin((6.2832 * n * t) / DUR + i);
const hang = follow(turned, 10, 0.4); // the leaves have weight: late, past it, and home

play((t) => {
  const hour = clock(t),
    s = sunAt(hour);
  // The light belongs to the sun: it goes down with it, and nothing has to fade.
  const strong = clamp(0.46 + 0.7 * s.up, 0.1, 1);
  for (const { r, node } of light) dotAt(node, s.x, s.y, r * strong);
  dotAt(sun, s.x, s.y, 104);
  put(night, { transform: `rotate(${hour * 15} 540 1110)` });
  const dark = clamp(0.3 - 4 * s.up, 0, 1);
  stars.forEach((n, i) => {
    put(n, { opacity: dark * (0.7 + 0.3 * wave(t, 5, i)) });
  });

  // The stem leads. The head reads the same keys 0.09 s later, each petal later still.
  const breath = 0.012 * wave(t, 3) + 0.007 * wave(t, 7);
  const bend = turned(t) + breath,
    look = turned(t - 0.09) + breath;
  const low = act(t, "sink"),
    tall = TALL - 46 * low;
  const top = { x: FOOT.x + 170 * bend, y: FOOT.y - tall + 60 * bend * bend };
  const mid = { x: FOOT.x - 40 * bend, y: FOOT.y - tall * 0.62 };
  put(stem, { d: `M${FOOT.x} ${FOOT.y + 30}Q${mid.x} ${mid.y} ${top.x} ${top.y}` });
  const onStem = (u) => {
    const v = 1 - u;
    return [
      v * v * FOOT.x + 2 * u * v * mid.x + u * u * top.x,
      v * v * (FOOT.y + 30) + 2 * u * v * mid.y + u * u * top.y,
    ];
  };
  for (const { up, side, node } of leaves) {
    const [x, y] = onStem(up);
    const a = -side * (26 - 16 * low) + 16 * hang(t - 0.04 * up);
    put(node, {
      d: `M0 0C${side * 60} -90 ${side * 170} -84 ${side * 236} -10C${side * 160} 34 ${side * 70} 40 0 0Z`,
      transform: `translate(${x} ${y}) rotate(${a})`,
    });
  }

  // A flat flower that turns: it gets narrow, and its middle moves to the side it looks at.
  const nod = 16 * look + 10 * act(t - 0.06, "sink") * look;
  put(head, {
    transform: `translate(${top.x + 30 * look} ${top.y}) rotate(${nod}) scale(${1 - 0.24 * look * look} 1)`,
  });
  petals.forEach((p, i) => {
    const a = (i / petals.length) * 360,
      late = 0.12 + 0.05 * chance(i);
    const long = (i % 2 ? 196 : 214) * act(t - late, "open") * (1 + 0.05 * wave(t, 3, 2 * i));
    const lean = 9 * (turned(t - late) - turned(t - 0.09));
    put(p, {
      d: `M-26 -70C-44 ${-long * 0.72} -20 ${-long * 0.94} 0 ${-long}C20 ${-long * 0.94} 44 ${-long * 0.72} 26 -70Z`,
      transform: `rotate(${a + lean})`,
    });
  });
  dotAt(ring, 14 * look, 0, 104);
  dotAt(heart, 32 * look, 0, 66);

  // Its shadow points away from the sun: long, short, long.
  const lit = clamp(s.up * 5, 0, 1);
  const far = clamp((-(s.x - 540) / Math.max(0.12, s.up)) * 0.42, -620, 620);
  put(shade, {
    d: `M${FOOT.x - 14} ${FOOT.y + 24}L${FOOT.x + far - 30} ${FOOT.y + 44}C${FOOT.x + far * 1.32} ${FOOT.y + 20} ${FOOT.x + far * 1.32} ${FOOT.y + 82} ${FOOT.x + far - 30} ${FOOT.y + 62}L${FOOT.x + 14} ${FOOT.y + 36}Z`,
    opacity: 0.5 * lit,
  });

  // Words come out of the ground when all is slow, and are gone before it runs again.
  said.forEach((node, i) => {
    const { on, off } = lines[i];
    put(node, { y: 1300 + 120 * (1 - arrive(t, on, on + 0.4)) + 120 * leave(t, off - 0.2, off) });
  });
});
