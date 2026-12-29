/**
 * The storyboard: every drawing is as large as every other one, and they are read as a page is, from
 * left to right and row by row. Here is how many stand in a row, and how large that lets them be.
 */

export interface Room {
  w: number;
  h: number;
  /** Width by height of a drawing. */
  ratio: number;
}

export interface Grid {
  columns: number;
  /** How wide a drawing is. */
  w: number;
}

/** Between two of them, and between two rows. */
export const GAP = { x: 16, y: 20 } as const;
/** Narrower than this, a drawing cannot be read: from there on the page is scrolled. */
const least = (ratio: number) => (ratio < 1 ? 124 : 168);

/** The height of the number, the name on its lines and the seconds, under a drawing `w` wide. */
const under = (title: string, w: number) => 34 + 22 * Math.ceil((title.length * 8.6) / (w - 26));

/** Room for all of `titles` in view where that can be; else as many in a row as can be read. */
export function gridOf(titles: readonly string[], { w, h, ratio }: Room): Grid {
  const n = titles.length;
  if (n === 0 || w <= 0 || h <= 0) return { columns: 1, w: 0 };
  const across = (columns: number) => (w - GAP.x * (columns - 1)) / columns;
  let best: Grid | undefined;
  for (let columns = 1; columns <= n; columns++) {
    const rows = Math.ceil(n / columns);
    let own = across(columns);
    // Smaller drawings leave their names fewer letters to a line, so it is looked at again.
    for (let i = 0; i < 4 && own > 0; i++) {
      const words = Array.from({ length: rows }, (_, row) =>
        Math.max(
          ...titles
            .slice(row * columns, (row + 1) * columns)
            .map((title) => under(title, Math.max(own, 60))),
        ),
      ).reduce((a, b) => a + b, 0);
      own = Math.min(own, ((h - GAP.y * (rows - 1) - words) / rows) * ratio);
    }
    if (own >= least(ratio) && (!best || own > best.w)) best = { columns, w: Math.floor(own) };
  }
  if (best) return best;
  const columns = Math.max(1, Math.floor((w + GAP.x) / (least(ratio) + GAP.x)));
  return { columns, w: Math.floor(across(columns)) };
}
