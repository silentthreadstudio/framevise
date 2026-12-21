/** The take's feel: a seeded random source, the gaps between keys and the mouse's easing. */

export type Random = () => number;

/** mulberry32: the same seed gives the same numbers on every machine. */
export function seeded(seed: number): Random {
  let state = seed | 0;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Milliseconds between `key` and the key after it: code is typed faster than a search box. */
export function keyGap(
  random: Random,
  where: "editor" | "page",
  key: string,
  next: string,
): number {
  if (where === "page") return Math.round(140 + 70 * random());
  if (key === " " && next === " ") return 26;
  let gap = 46 + 38 * random();
  if (key === "\n") gap += 150 + 120 * random();
  else if (next === " ") gap += 30 * random();
  return Math.round(gap);
}

export type Point = [number, number];

const ease = (p: number) => (p < 0.5 ? 4 * p * p * p : 1 - (-2 * p + 2) ** 3 / 2);

/** Where the mouse is at `p` (0 to 1) of a move: eased, along a slight arc like a hand's. */
export function along([x0, y0]: Point, [x1, y1]: Point, p: number): Point {
  const e = ease(p);
  const length = Math.hypot(x1 - x0, y1 - y0) || 1;
  const bend = 0.06 * length * Math.sin(Math.PI * e);
  return [
    x0 + (x1 - x0) * e - ((y1 - y0) / length) * bend,
    y0 + (y1 - y0) * e + ((x1 - x0) / length) * bend,
  ];
}

export const easeScroll = ease;
