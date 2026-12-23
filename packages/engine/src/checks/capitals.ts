/**
 * Shapes a capital draws and Latin x-height lowercase does not. A line of one height is capitals or
 * lowercase, and the floors check needs to know which. Most letters cannot say: c o s v w x z are
 * C O S V W X Z at another size. These forms can:
 *
 * - H: two full-height side stems, joined neither over the top nor under the bottom (H, N);
 * - T: a bar across the top over one centred stem;
 * - L: a full-height left stem with a bar along the foot and nothing above it;
 * - E: a full-height left stem with a bar at the top and another at mid height, open between (E, F);
 * - D: a full-height left stem, both of its corners square, closing a counter (B, D, P, R);
 * - A: a narrow apex over two feet, with a bar between them.
 *
 * None of them alone is proof. Cyrillic and Greek lowercase are drawn like small capitals, and a
 * shadow or a blur closes "r" and "n" into these forms. Only an A and a T shape on one line are
 * taken as certain: no good line of the Russian, Greek, shadowed, blurred, outlined, tilted or
 * loosely set ones measured had both. Any other shape only says the line may be capitals.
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
 * Under this height strokes and gaps are a few pixels and lowercase can draw these shapes, so none
 * is read. At 1080 such a line is under the least floor even as lowercase; a smaller frame's floor
 * is lower, and `floors.ts` states what then passes.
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

/** A shape a capital draws, by the name of the first rule that sees it. */
export type CapitalShape = "H" | "T" | "L" | "E" | "D" | "A";

export function capitalShape(g: Glyph): CapitalShape | undefined {
  const { w, h, on } = g;
  // Wider than any capital but a W or a Q: two letters run together.
  if (h < MIN_SHAPE_PX || w > 1.3 * h) return;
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
  if (stems && openAt(0, 0.15) && openAt(0.85, 1)) return "H";

  // T: a bar across the top, then only a stem in the middle.
  const stemOnly = band(0.35, 0.85).every(
    (r) => r.runs === 1 && !spans(r, 0.45) && Math.abs(r.left + r.right - w + 1) <= 0.25 * w,
  );
  if (stemOnly && band(0, 0.08).some((r) => whole(r, 0.9))) return "T";

  if (leftStem) {
    // L: a foot, and above it nothing but the stem.
    const bare = band(0.1, 0.6).every(
      (r) => r.runs === 1 && r.left <= 0.25 * w && r.right < 0.65 * w,
    );
    if (bare && band(0.93, 1).some((r) => whole(r, 0.8))) return "L";
    // E, F: a top bar, a middle bar and nothing but the stem between them.
    const top = band(0, 0.1).some((r) => whole(r, 0.75));
    const mid = band(0.35, 0.65).some((r) => whole(r, 0.5));
    const open = band(0.18, 0.4).some((r) => r.runs === 1 && r.right < 0.5 * w);
    if (top && mid && open) return "E";
    // B, D, P, R: square corners on the stem and a counter beside it.
    const x = columns.findIndex((c) => c >= STEM);
    const square = [0, 1, h - 2, h - 1].every((y) => on(x, y) || on(x + 1, y));
    const corner = (all[0]?.left ?? w) <= x && (all[h - 1]?.left ?? w) <= x;
    if (square && corner && g.counter()) return "D";
  }

  // A: a narrow apex, two feet and a bar between them.
  const apex = band(0, 0.08).every(
    (r) => r.runs === 1 && !spans(r, 0.45) && Math.abs(r.left + r.right - w + 1) <= 0.3 * w,
  );
  const feet = band(0.92, 1).every((r) => r.runs === 2 && spans(r, 0.85));
  if (apex && feet && band(0.5, 0.85).some((r) => r.runs === 1 && spans(r, 0.45))) return "A";
}
