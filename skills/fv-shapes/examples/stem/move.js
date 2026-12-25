// A ball falls into the earth. It was a seed: a stem lifts it out, and unfolds a leaf at each stop.
// LOOK: warm evening, everything filled, no outlines.
const EARTH = "#5d3427",
  STEM = "#1d5c46",
  LEAF = "#2f8a61",
  SEED = "#e4502a";
const { clamp, mix, travel, spring, ring, fall } = fvMotion;
const { make, put, dot, dotAt, play } = fvPage({ hot: SEED });

// 1 SHAPE: leaves, from the lowest: [px up the stem, side, long, wide]. Unequal on purpose.
const LEAVES = [
  [330, 1, 300, 92],
  [530, -1, 262, 84],
  [735, 1, 205, 66],
  [905, -1, 148, 48],
];
const R = 50,
  LIES = [560, 1464]; // the seed never changes size
// 2 PATH: where the stem stands and how it leans, in degrees, at s px from its foot.
const FOOT = [430, 1572],
  LONG = 1085,
  HOOK = 158;
const lean = (s) => 11 * Math.sin(s / 235) + 3;
// 3 TIMES: it lands, it waits, then it grows in three pushes: [from, to, px].
const LAND = 0.62,
  PUSHES = [
    [1.15, 2.05, 330],
    [2.1, 2.95, 330],
    [3.0, 3.8, 255],
  ],
  UPRIGHT = 3.15;

const START = LONG - PUSHES.reduce((sum, p) => sum + p[2], 0);
const grownAt = (t) => PUSHES.reduce((sum, [a, b, px]) => sum + px * travel(t, a, b), START);
/** The second at which the stem has grown past a leaf's place: then that leaf may open. */
const born = LEAVES.map(([px]) => {
  let t = 0;
  while (grownAt(t) < px + 100) t += 1 / 120;
  return t;
});

const stemNode = make("path", { fill: STEM });
const leaves = LEAVES.map(() => ({
  far: make("path", { fill: STEM }),
  near: make("path", { fill: LEAF }),
  rib: make("path", { fill: "none", stroke: STEM, "stroke-width": 9, "stroke-linecap": "round" }),
}));
const crumbs = Array.from({ length: 5 }, () => dot(EARTH));
const seed = dot();
const earth = make("path", { fill: EARTH });

play((t) => {
  // It is lifted by what is under it: each push makes the whole stem rock a little.
  const rock = PUSHES.reduce((sum, [, b], i) => sum + (3.4 + i) * ring(t - b + 0.12, 0.9, 1.5), 0);
  const air = 1.1 * Math.sin(t * 1.7) + 0.6 * Math.sin(t * 2.9 + 1);
  const bend = (s) => lean(s) + (rock + air) * (s / LONG) ** 1.4 * 2;
  const hook = HOOK * (1 - spring(t - UPRIGHT, 0.62, 0.6));
  const stem = fvStem.body({
    x: FOOT[0],
    y: FOOT[1],
    grown: grownAt(t),
    bend,
    hook,
    thick: 40,
    thin: 15,
  });
  put(stemNode, { d: stem.d, opacity: t > PUSHES[0][0] ? 1 : 0 });
  leaves.forEach((node, i) => {
    const [px, side, long, wide] = LEAVES[i];
    const open = clamp((t - born[i]) / 1.25);
    const shape = fvStem.leaf({
      ...stem.at(px),
      side,
      long,
      wide,
      open,
      droop: 40 + 6 * rock * side,
    });
    for (const k of ["far", "near", "rib"])
      put(node[k], { d: shape[k], opacity: open > 0 ? 1 : 0 });
  });
  // The seed sits on the tip, and hangs from it as long as the tip is turned over.
  const tip = stem.at(grownAt(t)),
    a = (tip.turn * Math.PI) / 180;
  const sit = { x: tip.x + (R - 6) * Math.sin(a), y: tip.y - (R - 6) * Math.cos(a) };
  // It lies half in the earth until the turned-over tip has taken hold of it.
  const held = travel(t, PUSHES[0][0] + 0.1, PUSHES[0][0] + 0.55);
  const lies = mix(LIES[1], Math.min(LIES[1], sit.y), held),
    x = mix(LIES[0], sit.x, held);
  const y = t < LAND ? mix(-80, lies, fall(t, 0, LAND)) : lies + 16 * ring(t - LAND, 3, 9);
  dotAt(seed, x, y, R, 0.16 * ring(t - LAND, 3.2, 8));
  crumbs.forEach((node, i) => {
    const s = Math.max(0, t - LAND),
      v = [-330, -190, 150, 260, 390][i],
      up = [560, 760, 820, 640, 470][i];
    const cy = 1470 - up * s + 1500 * s * s;
    put(node, {
      cx: LIES[0] + v * s,
      cy,
      rx: 9 + 3 * (i % 3),
      ry: 8 + 3 * (i % 2),
      opacity: s > 0.05 && cy < 1560 ? 1 : 0,
    });
  });
  // The earth: a dent from the blow, a crack-high mound where the stem comes through.
  const dent =
    20 * travel(t, LAND - 0.02, LAND + 0.05) * (1 - travel(t, 1.1, 1.6)) +
    12 * ring(t - LAND, 3, 7);
  const mound = 34 * travel(t, 1.0, 1.55);
  let d = "M-20 2000";
  for (let x = -20; x <= 1100; x += 10) {
    const near = Math.exp(-(((x - FOOT[0] - 25) / 105) ** 2));
    d += `L${x} ${(1505 - 34 * Math.sin((x + 160) / 330) + near * (dent - mound)).toFixed(2)}`;
  }
  put(earth, { d: `${d}L1100 2000Z` });
});
