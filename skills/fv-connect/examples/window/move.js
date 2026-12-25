// A drop of milk falls into black coffee. The coffee is the night, and the drop is its moon.
// What is already here that can be the next thing? One light round thing in the dark.
const { mix, clamp, span, leave, travel, fall, spring, ring, chance } = fvMotion;
const { make, put, dotAt, dot, play } = fvPage();

// 3 TIMES
const LET_GO = 0.95,
  HIT = 1.22, // the cause: the drop strikes, and its ring opens the window
  DIVE = 2.15,
  THERE = 3.3,
  LAMP = 3.95;

// 1 SHAPE: the next scene is drawn FIRST, in its own place. It says where its round thing stands.
// Two frames, two compositions: in the tall one the moon is over the house, in the wide one they
// stand on two sides of the lake. `land` is where the hills begin.
const { night, CUP } = {
  "9x16": {
    night: { moon: { x: 560, y: 545, r: 170 }, land: { x: 0, y: -185 } },
    CUP: { x: 520, y: 1040, r: 246 },
  },
  "16x9": {
    night: { moon: { x: 1240, y: 270, r: 142 }, land: { x: -330, y: -560 } },
    CUP: { x: 800, y: 632, r: 246 },
  },
}[document.getElementById("root").dataset.format];
// The round thing of now. It lies in the cup, not in its middle.
const DROP = { x: CUP.x + 46, y: CUP.y - 54, r: 29 };
// THE MEASURE: how much closer must we come, until the drop is the moon? A ratio, never by eye.
const K = night.moon.r / DROP.r;
const HIGH = 118; // how far above the coffee the lip of the jug is

/** Puts a scene so that its own point `own` lies on the screen at `at`, `k` times as large. */
const place = (own, at, k) =>
  `translate(${at.x} ${at.y}) scale(${k}) translate(${-own.x} ${-own.y})`;
const disc = (x, y, r, part, into) => make("circle", { cx: x, cy: y, r, class: part }, into);

// ---- the table, seen from above
const table = make("g");
for (let i = -1; i < 9; i++) {
  make("rect", { x: 40 + 250 * i, y: -200, width: 96, height: 2400, class: "stripe" }, table);
}
const saucer = make("g", { transform: `translate(${CUP.x} ${CUP.y})` }, table);
disc(34, 44, 424, "shade", saucer);
disc(0, 0, 424, "saucer", saucer);
disc(0, 0, 330, "saucer-well", saucer);
make("path", { d: "M196 196L330 330", class: "handle", "stroke-width": 62 }, saucer);
const spoon = make("g", { transform: "rotate(24) translate(-352 -20)" }, saucer);
make("rect", { x: -13, y: -20, width: 26, height: 300, rx: 13, class: "spoon" }, spoon);
make("ellipse", { cx: 0, cy: -70, rx: 42, ry: 64, class: "spoon" }, spoon);
disc(16, 20, 286, "shade", saucer);
disc(0, 0, 282, "cup", saucer);
disc(0, 0, CUP.r, "coffee", saucer);

// ---- the window: two round cuts, the ring of the drop inside the edge of the cup
const cut = (id) => disc(0, 0, 0, "cut", make("clipPath", { id }));
const byRing = cut("by-ring"),
  byCup = cut("by-cup");
const inCup = make("g", { "clip-path": "url(#by-cup)" });
const world = make("g", {}, make("g", { "clip-path": "url(#by-ring)" }, inCup));

// ---- the night. It is wider than the frame, because the cup shows more of it than the frame does.
make("rect", { x: -1600, y: -1400, width: 4400, height: 4400, class: "night" }, world);
const glow = [520, 330].map((r, i) =>
  disc(night.moon.x, night.moon.y, r, i ? "glow-near" : "glow-far", world),
);
const stars = Array.from({ length: 200 }, (_, i) =>
  disc(-1100 + 3900 * chance(i), -900 + 1650 * chance(i, 1), 1, "star", world),
);
const land = make("g", { transform: `translate(${night.land.x} ${night.land.y})` }, world);
const ridge = "L-160 1130L70 1010L250 1110L430 960L640 1130L850 1000L1090 1140L1400 980L2800 1260";
make("path", { d: `M-1700 1240L-700 1020${ridge}V1500H-1700Z`, class: "ridge" }, land);
make("rect", { x: -1700, y: 1236, width: 4600, height: 1600, class: "lake" }, land);
const glints = Array.from({ length: 9 }, (_, i) =>
  make("rect", { y: 1262 + 34 * i, height: 9 + i, rx: 7, class: "glint" }, land),
);
// The lamp's light hangs in the air over the lake: it is behind the shore, so it ends there.
const warm = [0, 0, 0, 0, 0].map(() => disc(800, 1487, 0, "warm", land));
const shore = "C-300 1560 40 1690 300 1650S760 1500 1080 1520S1900 1480 2800 1560";
make("path", { d: `M-1700 1620${shore}V3000H-1700Z`, class: "shore" }, land);
const home = make("g", { transform: "translate(800 1512)" }, land);
make("path", { d: "M-74 40V-62L0 -122L74 -62V40Z M34 -96V-150H58V-76Z", class: "house" }, home);
const lamp = make("rect", { x: -22, y: -50, width: 44, height: 50, class: "lamp" }, home);
const puffs = Array.from({ length: 5 }, () => disc(46, 0, 0, "smoke", home));
const pines = [
  [120, 1690, 1.5],
  [232, 1676, 1.05],
  [1000, 1540, 1.2],
];
for (const [x, y, k] of pines) {
  const d = "M0 -200L52 -96H28L74 0H-74L-28 -96H-52Z M-9 0H9V40H-9Z";
  make("path", { d, transform: `translate(${x} ${y}) scale(${k})`, class: "pine" }, land);
}

// ---- on top of both: the edge of the cup, two rings, the one thing that stays, and the jug
const onTop = make("g", { "clip-path": "url(#by-cup)" });
const first = disc(0, 0, 0, "ripple", onTop),
  second = disc(0, 0, 0, "ripple", onTop);
const lip = disc(0, 0, 0, "lip");
const mirrored = dot("mirrored"),
  moon = dot("moon");
const jug = make("g");
make("path", { d: "M100 -100L300 -300", class: "jug-handle", "stroke-width": 58 }, jug);
make("circle", { cx: 26, cy: 26, r: 214, class: "shade" }, jug);
make(
  "path",
  {
    d: "M-226 226C-190 130 -204 60 -204 0A204 204 0 1 1 0 204C-60 204 -130 190 -226 226Z",
    class: "jug",
  },
  jug,
);
const milk = make("path", { class: "milk" }, jug);

play((t) => {
  // 2 PATH: one number brings us closer. The place is reached first (at 80 %), then the size, so
  // that nothing slides at the end. Size goes in ratios: K ** u, never 1 + (K - 1) * u.
  const back = 0.045 * travel(t, DIVE - 0.32, DIVE) * (1 - span(t, DIVE, DIVE + 0.3)); // a breath
  const u = travel(t, DIVE, THERE),
    k = K ** (u - back);
  const way = travel(t, DIVE, mix(DIVE, THERE, 0.8));
  const at = { x: mix(DROP.x, night.moon.x, way), y: mix(DROP.y, night.moon.y, way) };
  const cup = { x: at.x + (CUP.x - DROP.x) * k, y: at.y + (CUP.y - DROP.y) * k, r: CUP.r * k };
  put(table, { transform: place(DROP, at, k) });
  put(world, { transform: place(night.moon, at, k / K) }); // its moon lies on the drop, always
  put(byCup, { cx: cup.x, cy: cup.y, r: cup.r });
  put(lip, { cx: cup.x, cy: cup.y, r: cup.r, "stroke-width": 20 * k });

  // The drop strikes: its ring runs out, and what it passes is night.
  const reach = (s) => (s <= 0 ? 0 : DROP.r + 640 * (1 - Math.exp(-1.35 * s))); // fast, then tired
  put(byRing, { cx: at.x, cy: at.y, r: reach(t - HIT) * k });
  for (const [node, late] of [
    [first, 0],
    [second, 0.22],
  ]) {
    const s = t - HIT - late;
    put(node, { cx: at.x, cy: at.y, r: reach(s) * k });
    put(node, { "stroke-width": s > 0 ? Math.max(0, 9 - 11 * s - 12 * late) * k : 0 });
  }

  // The jug: comes in, its milk runs to the lip, it lets one drop go, and it leaves faster.
  const come = travel(t, -0.25, 0.6),
    gone = leave(t, LET_GO + 0.04, LET_GO + 0.62);
  const lipX = DROP.x + 6 + 620 * (1 - come) + 760 * gone,
    lipY = DROP.y - HIGH - 12 - 420 * (1 - come) - 560 * gone;
  const tip = travel(t, 0.42, 0.85) - travel(t, LET_GO + 0.04, LET_GO + 0.3);
  put(jug, {
    transform: `translate(${lipX + 226} ${lipY - 226}) rotate(${-9 * tip - 14 * (1 - come)} -226 226)`,
    opacity: gone < 1 ? 1 : 0,
  });
  const q = mix(24, -28, tip) + 10 * ring(t - 0.6, 2.2, 5);
  put(milk, {
    d: `M${-176 - 40 * tip} ${176 + 40 * tip}C-150 ${110 + q} -164 60 -164 ${q}A164 164 0 0 1 ${164 - q} ${-q}A164 164 0 0 1 ${-q} 164C-60 164 -120 150 ${-176 - 40 * tip} ${176 + 40 * tip}Z`,
  });

  // The one thing that stays: hangs, falls, lands, is the moon. We look a little from the front, so
  // it goes down the frame, and in the coffee its own reflection comes up to meet it.
  const swell = travel(t, 0.6, LET_GO),
    down = fall(t, LET_GO, HIT);
  const height = HIGH * (1 - down);
  const flat = 1 + 0.55 * ring(t - HIT, 2.6, 6.5);
  const r = (t < HIT ? mix(36, DROP.r, down) * swell : DROP.r * flat) * k;
  const long = 0.3 * span(t, LET_GO, HIT) * (t < HIT ? 1 : 0); // fast things are long
  dotAt(moon, at.x, at.y - height, r, -long);
  dotAt(mirrored, DROP.x, DROP.y + height, t < HIT ? r : 0, -long);

  // The night was alive before we came in.
  glow.forEach((g, i) => {
    put(g, { r: [520, 330][i] + 10 * Math.sin(1.4 * t + 2 * i) });
  });
  stars.forEach((s, i) => {
    put(s, { r: (3 + 5 * chance(i, 2)) * (1 + 0.35 * Math.sin((2 + 2 * chance(i, 3)) * t + i)) });
  });
  glints.forEach((g, i) => {
    const w = (250 - 19 * i) * (1 + 0.22 * Math.sin(2.3 * t - 1.1 * i));
    put(g, { x: night.moon.x - night.land.x - w / 2 + 16 * Math.sin(1.7 * t + 0.9 * i), width: w });
  });
  puffs.forEach((p, i) => {
    const age = (0.34 * t + i / puffs.length) % 1;
    put(p, { cx: 46 + 90 * age * age + 8 * Math.sin(5 * age + i), cy: -160 - 190 * age });
    put(p, { r: 30 * Math.sin(Math.PI * age) ** 0.7 });
  });
  put(lamp, { opacity: t > LAMP ? 1 : 0 });
  warm.forEach((ring, i) => {
    put(ring, { r: (58 + 26 * i) * clamp(spring(t - LAMP - 0.03 * i, 2.2, 0.5), 0, 2) });
  });
});
