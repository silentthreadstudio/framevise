/**
 * Shapes only a capital draws. A line of one height is capitals or x-height lowercase, and the
 * floors check needs to know which. Most letters cannot say: c o s v w x z are C O S V W X Z at
 * another size. A few forms have no x-height lowercase twin, and one of them on a line settles it:
 *
 * - two full-height side stems, joined neither over the top nor under the bottom (H, N);
 * - a bar across the top over one centred stem (T);
 * - a full-height left stem with a bar along the foot and nothing above it (L);
 * - a full-height left stem with a bar at the top and another at mid height, open between (E, F);
 * - a full-height left stem, both of its corners square, closing a counter (B, D, P, R);
 * - a narrow apex over two feet, with a bar between them (A).
 */

/** A mark's pixels: its size, and whether the pixel at `x`, `y` of its box is its ink. */
export interface Glyph {
  w: number;
  h: number;
  on: (x: number, y: number) => boolean;
  /** Whether the ink closes round some ground. */
  counter: () => boolean;
}

/**
 * Under this height strokes and gaps are a few pixels and lowercase can draw these shapes. Such a
 * line needs no shape: even read as lowercase it stays under the least floor.
 */
const MIN_SHAPE_PX = 24;
/** A column inked on this share of the rows is a stem standing the glyph's full height. */
const STEM = 0.95;

interface Row {
  left: number;
  right: number;
  runs: number;
}

/** Each row's leftmost and rightmost ink and how many runs of ink it has. */
function rows({ w, h, on }: Glyph): Row[] {
  return Array.from({ length: h }, (_, y) => {
    const row = { left: w, right: -1, runs: 0 };
    for (let x = 0; x < w; x++) {
      if (!on(x, y)) continue;
      row.left = Math.min(row.left, x);
      row.right = x;
      if (x === 0 || !on(x - 1, y)) row.runs++;
    }
    return row;
  });
}

/** Whether the glyph's shape is one only a capital has. */
export function capitalOnly(g: Glyph): boolean {
  const { w, h, on } = g;
  // Wider than any capital but a W or a Q: two letters run together.
  if (h < MIN_SHAPE_PX || w > 1.3 * h) return false;
  const all = rows(g);
  const band = (from: number, to: number) =>
    all.slice(Math.floor(from * h), Math.max(Math.floor(from * h) + 1, Math.ceil(to * h)));
  const columns = Array.from({ length: w }, (_, x) => {
    let n = 0;
    for (let y = 0; y < h; y++) if (on(x, y)) n++;
    return n / h;
  });
  const stemIn = (from: number, to: number) =>
    columns.slice(Math.floor(from * w), Math.ceil(to * w)).some((c) => c >= STEM);
  const spans = (r: Row, share: number) => r.right - r.left + 1 >= share * w;
  const whole = (r: Row, share: number) => r.runs === 1 && spans(r, share);
  const leftStem = stemIn(0, 0.25);

  // H, N: the middle of the top and of the foot are open. n and m close the top, u the foot.
  const middle = Math.floor(w / 2);
  const openAt = (from: number, to: number) => {
    for (let y = Math.floor(from * h); y < Math.ceil(to * h); y++) if (on(middle, y)) return false;
    return true;
  };
  // Its sides are upright, which an x's are not.
  const upright = (edge: "left" | "right") => {
    const at = band(0.12, 0.88).map((r) => r[edge]);
    return Math.max(...at) - Math.min(...at) <= Math.max(1, 0.08 * w);
  };
  const stems = leftStem && stemIn(0.75, 1) && upright("left") && upright("right");
  if (stems && openAt(0, 0.15) && openAt(0.85, 1)) return true;

  // T: a bar across the top, then only a stem in the middle.
  const stemOnly = band(0.35, 0.85).every(
    (r) => r.runs === 1 && !spans(r, 0.45) && Math.abs(r.left + r.right - w + 1) <= 0.25 * w,
  );
  if (stemOnly && band(0, 0.08).some((r) => whole(r, 0.9))) return true;

  if (leftStem) {
    // L: a foot, and above it nothing but the stem.
    const bare = band(0.1, 0.6).every(
      (r) => r.runs === 1 && r.left <= 0.25 * w && r.right < 0.65 * w,
    );
    if (bare && band(0.93, 1).some((r) => whole(r, 0.8))) return true;
    // E, F: a top bar, a middle bar and nothing but the stem between them.
    const top = band(0, 0.1).some((r) => whole(r, 0.75));
    const mid = band(0.35, 0.65).some((r) => whole(r, 0.5));
    const open = band(0.18, 0.4).some((r) => r.runs === 1 && r.right < 0.5 * w);
    if (top && mid && open) return true;
    // B, D, P, R: square corners on the stem and a counter beside it.
    const x = columns.findIndex((c) => c >= STEM);
    const square = [0, 1, h - 2, h - 1].every((y) => on(x, y) || on(x + 1, y));
    const corner = (all[0]?.left ?? w) <= x && (all[h - 1]?.left ?? w) <= x;
    if (square && corner && g.counter()) return true;
  }

  // A: a narrow apex, two feet and a bar between them.
  const apex = band(0, 0.08).every(
    (r) => r.runs === 1 && !spans(r, 0.45) && Math.abs(r.left + r.right - w + 1) <= 0.3 * w,
  );
  const feet = band(0.92, 1).every((r) => r.runs === 2 && spans(r, 0.85));
  return apex && feet && band(0.5, 0.85).some((r) => r.runs === 1 && spans(r, 0.45));
}
