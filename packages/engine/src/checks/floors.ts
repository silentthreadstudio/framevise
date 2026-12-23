/**
 * The floors check (A7): text on the rendered frames is no smaller than the format's floor. A
 * design can pass its floor and the render fail it (the lyrics film's 9:16 did), so this reads
 * pixels, not the composition. The floors are cap heights, so the check finds lines of text (runs
 * of glyph-sized marks that contrast with the background and sit side by side, punctuation
 * included) and labels of one or two glyphs, and measures each one's cap height:
 *
 * - the line's baseline is fitted through its marks' feet, so a tilted tag keeps its capitals;
 *   marks off the baseline (descenders, brackets, quotes) are not measured;
 * - the shortest marks on the baseline are the x-height; the taller ones are capitals, digits or
 *   ascenders, and a tall mark that rises over the x-height as a single stem (b d h k l t) is an
 *   ascender, not measured;
 * - a line with no capital or digit has no cap on screen: it fails only when even the upper
 *   declared cap-to-x-height ratio leaves it under the floor;
 * - a label of one or two glyphs counts when it reads as a capital or numeral, has clear ground
 *   round it, and is framed or holds a counter;
 * - solid round marks are dots (punctuation, a dotted path), never measured, and a line of dots
 *   is not text;
 * - a long run of marks of one shape in even steps (thread, stitching, a ruled grid) may be a
 *   pattern or a string of one character: under the floor it is "could not tell", with its place,
 *   never a failure.
 *
 * A line under the floor that stays in one place is reported once, with the frames it was seen on.
 *
 * Pixels cannot tell a label from code or body text, so every line is held to the lowest floor
 * the format declares, with a pixel of rasterisation tolerance, and the headroom is reported.
 *
 * Known limits (measured on real faces, none on the hash map's masters):
 * - a few small drawn shapes (eyes, fingers, a fence's posts, hatching along a coast) measure as
 *   letters do and still fail: no shape measure tried separates them from small text;
 * - a real line of 12 or more of one character ("000000000000") is not judged, only placed;
 * - narrow monospaced lowercase with no taller glyph ("sums", "a = n % m") stands as tall against
 *   its width as capitals do, so it is measured as capitals and can fail at a passing size;
 * - a lowercase-only line is held only to the upper ratio, so it can pass up to about 20 % under
 *   the floor in a face whose real ratio is low (JetBrains Mono's is 1.26);
 * - some short labels are never measured, a false pass: an unframed "No." whose own full stop
 *   sits in its clearance, unframed numerals with no counter ("17", "7"), a lone round or wide
 *   capital (O, M, W), and one-character code tokens set apart by spaces.
 */
import type { Film, Format, FormatId } from "@framevise/spec";
import { type Exec, localExec } from "../media/exec.ts";
import { frames as decode, probe } from "../media/measure.ts";
import type { FormatFiles } from "./renders.ts";
import { type CheckReport, entries, type Finding, report } from "./report.ts";

/** A line of text (or a short label) found on a frame, in source pixels. */
export interface TextLine {
  x: number;
  y: number;
  w: number;
  h: number;
  /** How many glyphs the line holds (dots not counted). */
  glyphs: number;
  /**
   * The line's cap height, px, measured on a capital or digit. A line with no capital or digit on
   * screen has none: its cap lies somewhere in `capRange`.
   */
  capPx?: number;
  /** The line's x-height, px, when it has lowercase glyphs. */
  xPx?: number;
  /** For a line with no cap on screen, the cap its x-height allows at the declared ratios. */
  capRange?: [number, number];
  /** Why this may be a pattern and not text; under the floor such a line is not judged. */
  unsure?: string;
}

/**
 * The least cap height any text is held to, px on a frame whose short side is 1080, scaled to the
 * format (D89): a film may ask for more, never less.
 */
export const MIN_TEXT_CAP_PX = 40;

/** How far ink sits from the background's luma (0-255) to count as ink. */
const INK_CONTRAST = 64;
/** Marks shorter than this are specks or punctuation, not glyphs. */
const MIN_GLYPH_PX = 6;
/**
 * The declared cap-to-x-height ratios of a line with no capital or digit on screen. Text and code
 * faces sit inside them: the hash map's JetBrains Mono measures 1.26 on its rendered pixels and
 * its EB Garamond italic 1.55. Such a line fails only when even the upper ratio leaves it under
 * the floor.
 */
export const CAP_PER_X = { min: 1.25, max: 1.6 } as const;
/** Rasterisation tolerance: a cap this many px under the floor still passes. */
export const RASTER_TOLERANCE_PX = 1;
/** Marks on the baseline within this factor of the shortest one are x-height glyphs. */
const X_BAND = 1.12;
/** A mark about as wide as it is tall and this full of ink is a dot (0.5 when 8 px or smaller). */
const DOT_FILL = 0.7;
/**
 * A line whose glyphs all share a height is capitals and digits when they stand this much taller
 * than wide (monospaced capitals and digits do; lowercase is squarer), else lowercase.
 */
const CAP_ASPECT = 1.4;
/**
 * A tall glyph whose part over the x-height is no wider than this many strokes is an ascender
 * (b d f h k l t): a single stem rising over the x-height. Capitals and digits spread there.
 */
const STEM_STROKES = 1.6;
/**
 * A label of one or two glyphs is text only with clear ground this far round it (x its height),
 * and only when it is framed (a plate, a tag, a ticket) or holds a counter (0 4 6 8 9, a, o, ...):
 * a lone stroke of a drawing looks like a 1, an l or a bracket.
 */
const LABEL_CLEARANCE = 0.15;
/**
 * A pattern: at least `REPEAT_MIN` marks, all but `REPEAT_STRAYS` of one shape, in even steps. Of
 * the lab frames' real lines of 12 or more glyphs, at most 0.58 were of one shape; thread, stitches
 * and grids drawn in code measure 1. A word cannot hide in one: its letters are strays.
 */
const REPEAT_MIN = 12;
const REPEAT_STRAYS = 2;
/** Two marks have one shape when their ink, averaged to 8 by 8 cells, differs by this at most. */
const SHAPE_TOLERANCE = 0.15;
/** And when their widths and heights differ by this share at most, plus a pixel. */
const SIZE_TOLERANCE = 0.2;
/** A step from one mark to the next is even within this share of the median step, plus a pixel. */
const STEP_TOLERANCE = 0.25;
/**
 * Boxes of two frames that share this much of their union are one thing standing in one place. A
 * merged finding still names that place, so a wrong merge hides none.
 */
const SAME_PLACE = 0.5;

interface Mark {
  id: number;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  count: number;
}

/** The ink's marks and, per pixel, the mark it belongs to (-1 for none). */
interface Ink {
  w: number;
  h: number;
  owner: Int32Array;
  marks: Mark[];
  /** Glyph-sized marks that enclose others: boxes, tags, tickets. */
  frames: Mark[];
}

const height = (m: Mark) => m.y1 - m.y0 + 1;
const width = (m: Mark) => m.x1 - m.x0 + 1;
const fill = (m: Mark) => m.count / (width(m) * height(m));
const isDot = (m: Mark) =>
  width(m) <= 2 * height(m) &&
  height(m) <= 2 * width(m) &&
  fill(m) >= (Math.max(width(m), height(m)) <= 8 ? 0.5 : DOT_FILL);
/** Solid ink: a quote, an apostrophe, a dash. */
const SOLID_FILL = 0.85;

/** The lines of text on one frame of RGB bytes, `w` by `h`. */
export function textLines(rgb: Uint8Array, w: number, h: number): TextLine[] {
  const ink = glyphMarks(inkMask(rgb, w, h), w, h);
  const marks = ink.marks;
  const parent = marks.map((_, i) => i);
  const find = (i: number): number => {
    while (parent[i] !== i) {
      parent[i] = parent[parent[i] as number] as number;
      i = parent[i] as number;
    }
    return i;
  };
  // Sorted by left edge, a mark only needs to look right until the gap is too wide.
  for (let i = 0; i < marks.length; i++) {
    const a = marks[i] as Mark;
    for (let j = i + 1; j < marks.length; j++) {
      const b = marks[j] as Mark;
      const gap = b.x0 - a.x1 - 1;
      if (gap > 2 * Math.max(height(a), 3 * MIN_GLYPH_PX)) break;
      if (linked(a, b, gap)) parent[find(j)] = find(i);
    }
  }
  const groups = new Map<number, Mark[]>();
  for (const [i, m] of marks.entries()) {
    const root = find(i);
    groups.set(root, [...(groups.get(root) ?? []), m]);
  }
  const lines: TextLine[] = [];
  for (const group of groups.values()) {
    const glyphs = group.filter((m) => !isDot(m));
    if (glyphs.length === 0) continue; // dots alone: a dotted path or a run of points
    if (glyphs.length <= 2 && !label(ink, group, glyphs)) continue;
    const x = Math.min(...group.map((m) => m.x0));
    const y = Math.min(...group.map((m) => m.y0));
    lines.push({
      x,
      y,
      w: Math.max(...group.map((m) => m.x1)) - x + 1,
      h: Math.max(...group.map((m) => m.y1)) - y + 1,
      glyphs: glyphs.length,
      ...measure(ink, glyphs),
      ...(repeats(ink, glyphs) ? { unsure: "marks of one shape in even steps" } : {}),
    });
  }
  return lines.sort((p, q) => p.y - q.y || p.x - q.x);
}

/** Whether the marks are one shape over and over in even steps, but for a stray or two. */
function repeats(ink: Ink, glyphs: readonly Mark[]): boolean {
  if (glyphs.length < REPEAT_MIN) return false;
  const cx = glyphs.map((m) => (m.x0 + m.x1) / 2).sort((p, q) => p - q);
  const steps = cx.slice(1).map((x, i) => x - (cx[i] as number));
  const step = median(steps);
  const uneven = steps.filter((v) => Math.abs(v - step) > STEP_TOLERANCE * step + 1);
  if (uneven.length > REPEAT_STRAYS) return false;
  const shapes = glyphs.map((m) => shape(ink, m));
  const close = (a: number, b: number) => Math.abs(a - b) <= SIZE_TOLERANCE * a + 1;
  return shapes.some((a, i) => {
    const m = glyphs[i] as Mark;
    let strays = 0;
    for (const [j, b] of shapes.entries()) {
      const o = glyphs[j] as Mark;
      const off = a.reduce((sum, v, k) => sum + Math.abs(v - (b[k] ?? 0)), 0) / a.length;
      const alike = close(width(m), width(o)) && close(height(m), height(o));
      if (!alike || off > SHAPE_TOLERANCE) strays++;
      if (strays > REPEAT_STRAYS) return false;
    }
    return true;
  });
}

/**
 * A mark's share of ink in each cell of an 8 by 8 grid over its box, from 4 by 4 points a cell, so
 * a mark a few pixels wide fills the grid as a large one does.
 */
function shape(ink: Ink, m: Mark): Float64Array {
  const cells = new Float64Array(64);
  for (let j = 0; j < 32; j++)
    for (let i = 0; i < 32; i++) {
      const x = m.x0 + Math.floor(((i + 0.5) * width(m)) / 32);
      const y = m.y0 + Math.floor(((j + 0.5) * height(m)) / 32);
      const k = 8 * (j >> 2) + (i >> 2);
      if (ink.owner[y * ink.w + x] === m.id) cells[k] = (cells[k] ?? 0) + 1 / 16;
    }
  return cells;
}

/**
 * Two marks belong to one line when they sit close side by side and share their height band. A
 * mark under half the other's height joins only from inside its band (punctuation).
 */
function linked(a: Mark, b: Mark, gap: number): boolean {
  const [big, small] = height(a) >= height(b) ? [a, b] : [b, a];
  const tall = height(big);
  const overlap = Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0) + 1;
  const near = gap <= 1.25 * tall && gap >= -0.5 * Math.min(width(a), width(b));
  if (height(small) < 0.6 * tall) {
    // Punctuation: quotes over the x-height, commas under the baseline, dashes between.
    return (
      near && overlap >= 1 && small.y0 >= big.y0 - 0.5 * tall && small.y1 <= big.y1 + 0.5 * tall
    );
  }
  return near && overlap >= 0.5 * height(small) && tall <= 2 * height(small);
}

/**
 * Whether one or two marks read as a label (a numeral, "No") rather than strokes of a drawing. A
 * label holds a capital or digit: a taller glyph beside a shorter one, or glyphs standing
 * `CAP_ASPECT` taller than wide. A lone round mark (an o, a drawn ring, a mouth) is not one.
 */
function label(ink: Ink, group: readonly Mark[], glyphs: readonly Mark[]): boolean {
  if (glyphs.every((m) => fill(m) >= SOLID_FILL)) return false; // quotes, dashes
  const heights = glyphs.map(height);
  const mixed = Math.max(...heights) > X_BAND * Math.min(...heights);
  if (!mixed && median(glyphs.map((m) => height(m) / width(m))) < CAP_ASPECT) return false;
  if (!clear(ink, group)) return false;
  const x0 = Math.min(...group.map((m) => m.x0));
  const y0 = Math.min(...group.map((m) => m.y0));
  const x1 = Math.max(...group.map((m) => m.x1));
  const y1 = Math.max(...group.map((m) => m.y1));
  const framed = ink.frames.some((f) => f.x0 < x0 && f.y0 < y0 && f.x1 > x1 && f.y1 > y1);
  return framed || glyphs.some((m) => hasCounter(ink, m));
}

/** Whether a mark encloses ground (a counter): ground in its box the box's edge cannot reach. */
function hasCounter(ink: Ink, m: Mark): boolean {
  const w = width(m) + 2;
  const h = height(m) + 2;
  const ground = new Uint8Array(w * h);
  for (let y = 1; y < h - 1; y++)
    for (let x = 1; x < w - 1; x++)
      if (ink.owner[(m.y0 + y - 1) * ink.w + m.x0 + x - 1] === m.id) ground[y * w + x] = 1;
  // Flood the ground from the padded border; any ground left over is a counter.
  const stack = [0];
  ground[0] = 2;
  while (stack.length > 0) {
    const p = stack.pop() as number;
    const x = p % w;
    for (const q of [p - w, p + w, x > 0 ? p - 1 : -1, x < w - 1 ? p + 1 : -1]) {
      if (q < 0 || q >= w * h || ground[q] !== 0) continue;
      ground[q] = 2;
      stack.push(q);
    }
  }
  let enclosed = 0;
  for (const v of ground) if (v === 0) enclosed++;
  return enclosed >= 2;
}

/** No ink but the group's own round it, `LABEL_CLEARANCE` of its height out. */
function clear(ink: Ink, group: readonly Mark[]): boolean {
  const ids = new Set(group.map((m) => m.id));
  const tall = Math.max(...group.map(height));
  const pad = Math.ceil(LABEL_CLEARANCE * tall);
  const x0 = Math.max(0, Math.min(...group.map((m) => m.x0)) - pad);
  const x1 = Math.min(ink.w - 1, Math.max(...group.map((m) => m.x1)) + pad);
  const y0 = Math.max(0, Math.min(...group.map((m) => m.y0)) - pad);
  const y1 = Math.min(ink.h - 1, Math.max(...group.map((m) => m.y1)) + pad);
  for (let y = y0; y <= y1; y++)
    for (let x = x0; x <= x1; x++) {
      const owner = ink.owner[y * ink.w + x] as number;
      if (owner !== -1 && !ids.has(owner)) return false;
    }
  return true;
}

/** A line's cap height from its glyphs (dots already set aside). */
function measure(ink: Ink, glyphs: readonly Mark[]): Pick<TextLine, "capPx" | "xPx" | "capRange"> {
  const base = onBaseline(glyphs);
  const heights = base.map(height).sort((p, q) => p - q);
  // The shortest height shared by enough marks: one stray speck does not set the x-height.
  const need = base.length >= 4 ? 2 : 1;
  const shortest =
    heights.find((v) => heights.filter((o) => o >= v && o <= X_BAND * v).length >= need) ?? 0;
  const tallest = heights[heights.length - 1] ?? 0;
  if (base.length <= 2) return { capPx: tallest }; // a short label: numerals, capitals
  let xPx: number;
  let capitals: Mark[];
  if (tallest <= X_BAND * shortest) {
    // One height on the baseline: a run of capitals and digits, or of lowercase.
    if (median(base.map((m) => height(m) / width(m))) >= CAP_ASPECT) return { capPx: tallest };
    xPx = median(heights);
    capitals = [];
  } else {
    xPx = median(heights.filter((v) => v >= shortest && v <= X_BAND * shortest));
    capitals = base.filter((m) => height(m) > X_BAND * shortest && !stemTopped(ink, m, xPx));
  }
  if (capitals.length > 0) return { capPx: Math.max(...capitals.map(height)), xPx };
  return { xPx, capRange: [round(xPx * CAP_PER_X.min), round(xPx * CAP_PER_X.max)] };
}

/**
 * Whether a tall mark rises over the x-height as a single stem: across the upper part of the rise
 * (above a t's crossbar), its ink is never wider than `STEM_STROKES` of its stroke width.
 */
function stemTopped(ink: Ink, m: Mark, xPx: number): boolean {
  const runs: number[] = [];
  const spans: number[] = [];
  const rise = Math.floor(0.8 * (height(m) - xPx));
  for (let y = m.y0; y <= m.y1; y++) {
    let left = -1;
    let right = -1;
    let run = 0;
    for (let x = m.x0; x <= m.x1 + 1; x++) {
      const on = x <= m.x1 && ink.owner[y * ink.w + x] === m.id;
      if (on) {
        run++;
        if (left === -1) left = x;
        right = x;
      } else if (run > 0) {
        runs.push(run);
        run = 0;
      }
    }
    if (y < m.y0 + rise && left !== -1) spans.push(right - left + 1);
  }
  const stroke = median(runs);
  return spans.length > 0 && Math.max(...spans) <= STEM_STROKES * stroke;
}

/**
 * The marks whose feet sit on the line's baseline. The baseline is fitted (a median slope, so a
 * tilted tag keeps it) through the feet of the line's body glyphs (at least 0.6 of its upper
 * quartile height): quotes and dashes, which stand off it and can outnumber the letters of a short
 * word, do not pull it.
 */
function onBaseline(group: readonly Mark[]): Mark[] {
  if (group.length <= 2) return [...group];
  const heights = group.map(height).sort((p, q) => p - q);
  const tall = heights[Math.floor(0.75 * (heights.length - 1))] ?? 0;
  const body = group.filter((m) => height(m) >= 0.6 * tall);
  const cx = (m: Mark) => (m.x0 + m.x1) / 2;
  const slopes: number[] = [];
  for (const [i, a] of body.entries())
    for (const b of body.slice(i + 1))
      if (cx(b) !== cx(a)) slopes.push((b.y1 - a.y1) / (cx(b) - cx(a)));
  const slope = slopes.length > 0 ? median(slopes) : 0;
  const at = median(body.map((m) => m.y1 - slope * cx(m)));
  const tolerance = Math.max(2, 0.06 * median(body.map(height)));
  return group.filter((m) => Math.abs(m.y1 - (at + slope * cx(m))) <= tolerance);
}

function median(values: readonly number[]): number {
  const s = [...values].sort((p, q) => p - q);
  const mid = s.length >> 1;
  return s.length % 2 ? (s[mid] ?? 0) : ((s[mid - 1] ?? 0) + (s[mid] ?? 0)) / 2;
}

const round = (v: number) => Math.round(v * 10) / 10;

/** 1 where a pixel's luma is far from the frame's most common luma (the background). */
function inkMask(rgb: Uint8Array, w: number, h: number): Uint8Array {
  const luma = new Uint8Array(w * h);
  const histogram = new Uint32Array(256);
  for (let i = 0; i < w * h; i++) {
    const y = Math.round(
      0.299 * (rgb[3 * i] ?? 0) + 0.587 * (rgb[3 * i + 1] ?? 0) + 0.114 * (rgb[3 * i + 2] ?? 0),
    );
    luma[i] = y;
    histogram[y] = (histogram[y] ?? 0) + 1;
  }
  let background = 0;
  for (let v = 1; v < 256; v++)
    if ((histogram[v] ?? 0) > (histogram[background] ?? 0)) background = v;
  return luma.map((y) => (Math.abs(y - background) > INK_CONTRAST ? 1 : 0));
}

/**
 * The ink's 8-connected marks. The glyph-shaped ones (tall enough, no wider than twice their
 * height, well under the frame's height, not enclosing another: a box around a numeral is a
 * frame, not a glyph) are returned sorted by left edge; every mark keeps its pixels in `owner`.
 */
function glyphMarks(ink: Uint8Array, w: number, h: number): Ink {
  const owner = new Int32Array(w * h).fill(-1);
  const stack = new Int32Array(w * h);
  const all: Mark[] = [];
  let id = 0;
  for (let start = 0; start < w * h; start++) {
    if (!ink[start] || owner[start] !== -1) continue;
    const m: Mark = { id: id++, x0: w, y0: h, x1: 0, y1: 0, count: 0 };
    let top = 0;
    stack[top++] = start;
    owner[start] = m.id;
    while (top > 0) {
      const p = stack[--top] as number;
      const px = p % w;
      const py = (p - px) / w;
      m.count++;
      if (px < m.x0) m.x0 = px;
      if (px > m.x1) m.x1 = px;
      if (py < m.y0) m.y0 = py;
      if (py > m.y1) m.y1 = py;
      for (let dy = -1; dy <= 1; dy++) {
        const ny = py + dy;
        if (ny < 0 || ny >= h) continue;
        for (let dx = -1; dx <= 1; dx++) {
          const nx = px + dx;
          const q = ny * w + nx;
          if (nx < 0 || nx >= w || owner[q] !== -1 || !ink[q]) continue;
          owner[q] = m.id;
          stack[top++] = q;
        }
      }
    }
    const mh = height(m);
    if (mh >= MIN_GLYPH_PX && mh <= h / 5 && width(m) <= 2 * mh) all.push(m);
  }
  const encloses = (a: Mark, b: Mark) =>
    a !== b && a.x0 < b.x0 && a.y0 < b.y0 && a.x1 > b.x1 && a.y1 > b.y1;
  const frames = all.filter((a) => all.some((b) => encloses(a, b)));
  const marks = all.filter((a) => !frames.includes(a)).sort((p, q) => p.x0 - q.x0);
  return { w, h, owner, marks, frames };
}

/** The smallest floor the format declares, px. */
function declaredFloor(format: Format): number {
  const { textPx, labelCapPx, codePx } = format.floors;
  return Math.min(textPx, labelCapPx, codePx ?? Number.POSITIVE_INFINITY);
}

const minimumFloor = (format: Format) =>
  round((MIN_TEXT_CAP_PX * Math.min(format.w, format.h)) / 1080);

/** The floor a format's text is held to, px: what it declares, never under the minimum. */
export function lowestFloor(format: Format): number {
  return Math.max(minimumFloor(format), declaredFloor(format));
}

/** The floor as a finding names it, saying when the minimum stands over what was declared. */
function floorNamed(format: Format): string {
  const floor = `the floor is ${lowestFloor(format)} px cap`;
  if (declaredFloor(format) >= minimumFloor(format)) return floor;
  return `${floor} (the format declares ${declaredFloor(format)} px; never under ${MIN_TEXT_CAP_PX} px on a 1080 px short side)`;
}

/** The most cap a line can have: its measured cap, or the top of its allowed range. */
const upperCap = (l: TextLine) => l.capPx ?? l.capRange?.[1] ?? 0;

/** A line as the report names it, with its headroom over the floor. */
function described(l: TextLine, floor: number): string {
  const where = `at ${l.x},${l.y} (${l.w}x${l.h}, ${l.glyphs} glyph${l.glyphs === 1 ? "" : "s"})`;
  const headroom = round(upperCap(l) - floor);
  const sign = headroom >= 0 ? "+" : "";
  if (l.capPx !== undefined) return `${l.capPx} px cap ${where}, ${sign}${headroom} px`;
  const [low, high] = l.capRange ?? [0, 0];
  return `no cap on screen ${where}: x-height ${l.xPx} px allows a cap of ${low}-${high} px, ${sign}${headroom} px at most`;
}

/** A thing under the floor as the frames read so far have seen it. */
interface Sighting {
  /** Its smallest sighting, the one a finding describes. */
  worst: TextLine;
  /** Its box on the last frame it was seen on. */
  at: TextLine;
  first: number;
  last: number;
  frames: number;
}

/** The share of their union two boxes have in common. */
function overlap(a: TextLine, b: TextLine): number {
  const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  const h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  const both = Math.max(0, w) * Math.max(0, h);
  return both / (a.w * a.h + b.w * b.h - both);
}

/** Adds one frame's line to what stands in its place, or as a new thing. */
function sight(seen: Sighting[], line: TextLine, frame: number): void {
  const s = seen.find((o) => o.last !== frame && overlap(o.at, line) >= SAME_PLACE);
  if (!s) {
    seen.push({ worst: line, at: line, first: frame, last: frame, frames: 1 });
    return;
  }
  if (upperCap(line) < upperCap(s.worst)) s.worst = line;
  s.at = line;
  s.last = frame;
  s.frames++;
}

const again = (s: Sighting) =>
  s.frames > 1 ? `, seen on ${s.frames} frames up to frame ${s.last}` : "";

/** One finding for each frame on which something is first seen. */
function firstSeen(
  seen: readonly Sighting[],
  format: FormatId,
  ok: false | null,
  said: (s: Sighting) => string,
  floor: string,
): Finding[] {
  return [...new Set(seen.map((s) => s.first))].map((frame) => ({
    ok,
    subject: `frame ${frame}`,
    format,
    message: `${seen
      .filter((s) => s.first === frame)
      .map(said)
      .join("; ")}; ${floor}`,
  }));
}

/**
 * Each format's text against its lowest floor, on one frame every `every` frames (one a second by
 * default, starting half a second in, away from the cuts). A line fails when its cap (or, with no
 * cap on screen, the most cap its x-height allows) is more than the tolerance under the floor;
 * one that may be a pattern is not judged. With nothing failed and something not judged, every
 * finding is not judged, so the report holds no failure.
 */
export async function checkFloors(
  input: { film: Pick<Film, "formats">; files: FormatFiles; every?: number },
  exec: Exec = localExec,
): Promise<CheckReport> {
  const findings: Finding[] = [];
  for (const [format, file] of entries(input.files)) {
    const spec = input.film.formats[format];
    const v = (await probe(file, exec)).video;
    if (!spec || !v) {
      findings.push({ ok: false, subject: file, format, message: "no format or no picture" });
      continue;
    }
    const floor = lowestFloor(spec);
    const step = input.every ?? Math.round(v.fps);
    const sample: number[] = [];
    for (let f = Math.floor(step / 2); f < v.frames; f += step) sample.push(f);
    const decoded = await decode(file, sample, exec);
    let lines = 0;
    let least: TextLine | undefined;
    let leastX: TextLine | undefined;
    let noCap = 0;
    const small: Sighting[] = [];
    const doubtful: Sighting[] = [];
    try {
      for (const frame of sample) {
        const found = textLines(decoded.read(frame), decoded.w, decoded.h);
        for (const l of found) {
          const under = upperCap(l) < floor - RASTER_TOLERANCE_PX;
          if (under) sight(l.unsure ? doubtful : small, l, frame);
          if (l.unsure) continue;
          lines++;
          if (l.capPx === undefined) {
            noCap++;
            if (!leastX || upperCap(l) < upperCap(leastX)) leastX = l;
          } else if (!least || l.capPx < (least.capPx ?? 0)) least = l;
        }
      }
    } finally {
      decoded.close();
    }
    const named = floorNamed(spec);
    const failed = (s: Sighting) => `${described(s.worst, floor)}${again(s)}`;
    const unjudged = (s: Sighting) =>
      `could not tell if this is text: ${s.worst.glyphs} ${s.worst.unsure} at ${s.worst.x},${s.worst.y} (${s.worst.w}x${s.worst.h})${again(s)}`;
    const failures = firstSeen(small, format, false, failed, named);
    const doubts = firstSeen(doubtful, format, null, unjudged, named);
    findings.push(...failures, ...doubts);
    if (failures.length > 0) continue;
    const measured = least ? `the least headroom ${described(least, floor)}` : "no cap measured";
    const unmeasured = leastX ? `, the least ${described(leastX, floor)}` : "";
    const summary = `${lines} text lines on ${sample.length} frames, ${measured}; ${noCap} with no cap on screen${unmeasured}; ${named}`;
    const doubt = doubts[0];
    if (doubt) doubt.message = `${doubt.message}. Else: ${summary}`;
    else findings.push({ ok: true, subject: file, format, message: summary });
  }
  return report("floors", findings);
}
