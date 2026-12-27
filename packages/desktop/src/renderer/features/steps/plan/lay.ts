/**
 * Where the moments lie: in rows from left to right, all of them in view, as large as the room lets
 * them be. The row of the big moment is higher, and the others in it stand on the same ground.
 */
export interface Place {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface Room {
  w: number;
  h: number;
  /** Width by height of a sketch. */
  ratio: number;
  gap: number;
}

/** How much higher than those beside it the big one is, at least. */
const BIGGER = 1.38;
/** Rows of small ones may differ as much, so that each fills the width. */
const UNEVEN = 1.35;
/** How finely the sizes are tried. */
const STEPS = 24;

interface Try {
  score: number;
  small: number[];
  high: number;
}

/** The places of `n` moments; `big` is the place of the big one in the order, none without it. */
export function lay(n: number, big: number | undefined, room: Room): Place[] {
  if (n === 0 || room.w <= 0 || room.h <= 0) return [];
  let best: { rows: number[]; of: Try } | undefined;
  for (const rows of splits(n)) {
    const of = fit(rows, big, room);
    if (of && (!best || of.score > best.of.score)) best = { rows, of };
  }
  if (!best) return [];
  const { rows, of } = best;
  const { ratio, gap } = room;
  const at = rowOf(rows, big);
  const heights = rows.map((_, i) => (i === at ? of.high : (of.small[i] ?? 0)));
  const all = heights.reduce((a, b) => a + b, 0) + gap * (rows.length - 1);
  let y = Math.max(0, (room.h - all) / 2);
  let i = 0;
  return rows.flatMap((count, row) => {
    const small = of.small[row] ?? 0;
    const line = heights[row] ?? 0;
    const sizes = Array.from({ length: count }, () => (i++ === big ? of.high : small));
    const wide = sizes.reduce((sum, h) => sum + h * ratio, 0) + gap * (count - 1);
    let x = Math.max(0, (room.w - wide) / 2);
    const places = sizes.map((h) => {
      const place = { x, y: y + line - h, w: h * ratio, h };
      x += h * ratio + gap;
      return place;
    });
    y += line + gap;
    return places;
  });
}

const rowOf = (rows: readonly number[], big: number | undefined): number => {
  if (big === undefined) return -1;
  let end = 0;
  return rows.findIndex((count) => {
    end += count;
    return big < end;
  });
};

/** Every way to put `n` in up to five rows that differ little in how many they hold. */
function splits(n: number): number[][] {
  const found: number[][] = [];
  const add = (rows: number[], left: number, of: number) => {
    if (of === 1) {
      if (left > 0) found.push([...rows, left]);
      return;
    }
    const even = left / of;
    for (let k = Math.max(1, Math.floor(even - 2)); k <= Math.min(left - of + 1, even + 2); k++) {
      add([...rows, k], left - k, of - 1);
    }
  };
  for (let of = 1; of <= Math.min(5, n); of++) add([], n, of);
  return found;
}

/** The sizes for one way: as much of the room filled as can be, and no moment much smaller. */
function fit(rows: readonly number[], big: number | undefined, room: Room): Try | undefined {
  const { w, h, ratio, gap } = room;
  const at = rowOf(rows, big);
  const free = h - gap * (rows.length - 1);
  const full = rows.map((count) => (w - gap * (count - 1)) / count / ratio);
  let best: Try | undefined;
  const weigh = (small: number[], high: number) => {
    const list = small.filter((_, i) => i !== at || (rows[i] ?? 1) > 1);
    const [low, top] = [Math.min(...list), Math.max(...list)];
    if (top > low * UNEVEN || (high > 0 && high < top * BIGGER)) return;
    const area = small.reduce(
      (sum, own, i) => sum + own ** 2 * ratio * ((rows[i] ?? 1) - (i === at ? 1 : 0)),
      high ** 2 * ratio,
    );
    // A short row between long ones looks as if something were missing there.
    const empty = rows.map((count, i) => {
      const [one, own] = i === at ? [high, count - 1] : [0, count];
      return 1 - ((one + (small[i] ?? 0) * own) * ratio + gap * (count - 1)) / w;
    });
    // The smallest one counts as much as all of them: it must be read too.
    const n = rows.reduce((a, b) => a + b, 0);
    const score =
      area / (w * h) +
      1.3 * low * Math.sqrt((n * ratio) / (w * h)) -
      0.5 * (Math.max(...empty) - Math.min(...empty));
    if (!best || score > best.score) best = { score, small, high };
  };
  const top = Math.min(free, Math.max(...full));
  for (let step = STEPS; step > 3; step--) {
    const cap = (top * step) / STEPS;
    const small = full.map((own, i) => (i === at ? 0 : Math.min(own, cap)));
    const left = free - small.reduce((a, b) => a + b, 0);
    if (left < 0) continue;
    if (at < 0) {
      weigh(small, 0);
      continue;
    }
    const beside = (rows[at] ?? 1) - 1;
    const highest = Math.min(left, (w - beside * gap) / ratio);
    for (let part = STEPS; part > STEPS / 3; part--) {
      const high = (highest * part) / STEPS;
      const room = (w - high * ratio - beside * gap) / Math.max(1, beside) / ratio;
      // Alone in its row it would stand between two empty places, unless it fills it.
      if (beside === 0 && high * ratio < w * 0.8) break;
      const own = beside === 0 ? 0 : Math.min(room, high / BIGGER);
      if (own >= 0) weigh(Object.assign([...small], { [at]: own }), high);
    }
  }
  return best;
}
