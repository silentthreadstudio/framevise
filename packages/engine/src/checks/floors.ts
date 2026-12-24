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
 * - a line of one height is capitals and digits when its glyphs stand tall and narrow, or when its
 *   shapes make that certain (an A and a T, `capitals.ts`) and it touches no edge of the frame,
 *   which may have cut it, else lowercase. Told by shape, its cap is the middle glyph's height:
 *   round capitals overshoot it;
 * - a line read as lowercase that holds some capital shape, and would be under the floor as
 *   capitals, does not fail: it passes with a warning to look at it;
 * - a line with no capital or digit has no cap on screen: it fails only when even the upper
 *   declared cap-to-x-height ratio leaves it under the floor;
 * - a label of one or two glyphs counts when it reads as a capital or numeral, has clear ground
 *   round it, and is framed or holds a counter;
 * - solid round marks are dots (punctuation, a dotted path), never measured, and a line of dots
 *   is not text.
 *
 * A line under the floor is judged at rest: where its height grows a moment before or after, it was
 * caught mid-reveal (a mask, a zoom), and its fullest height is judged instead.
 *
 * A line under the floor that stays in one place with the same ink is reported once, at its smallest
 * sighting, with the frames it was seen on.
 *
 * A line under the floor whose whole box lies inside one of the film's `glanceAreas`, while that
 * area is up, is left out: each area is listed with its reason and, where there is a page, the
 * words of what it left out. A line the area only touches is judged. A still is held to the same
 * areas as the film's frame it is.
 *
 * Where framevise draws the frame itself, a line under the floor is looked up in its page. The frame
 * is drawn again with every text unpainted: if the line's place changes it is text and fails, with
 * its words. Where that copy differs elsewhere as well, it is held against a plain copy of the page
 * instead of the frame, if that one is the frame. If the line does not change, the frame is drawn
 * again with boxes and simple shapes unpainted. What goes then (a circle, ellipse, rect, line,
 * border or box that nothing clips, masks or fills with a picture) is a drawing and no finding.
 * Where a canvas, a picture or a video stands there, they are hidden in a third copy, and the line
 * is a drawing only if the page then lists none of them there and its marks still stand. A copy says
 * something about a line by what changed there; where nothing did, it says nothing unless the page
 * lists none of what the copy was to take away. What stays (a path, a polygon, a canvas, a picture, a video)
 * is "could not tell", never a pass, as is a copy that cannot be made or does not match the frame:
 * one finding for the lines of a frame with one reason, naming their places. With no page the
 * pixels judge alone.
 *
 * Pixels cannot tell a label from code or body text, so every line is held to the lowest floor
 * the format declares, with a pixel of rasterisation tolerance, and the headroom is reported.
 *
 * Known limits (measured on real faces, none on the hash map's masters):
 * - narrow monospaced lowercase with no taller glyph ("sums", "a = n % m") stands as tall against
 *   its width as capitals do, so it is measured as capitals and can fail at a passing size;
 * - a lowercase-only line is held only to the upper ratio, so it can pass up to about 20 % under
 *   the floor in a face whose real ratio is low (JetBrains Mono's is 1.26);
 * - some short labels are never measured, a false pass: an unframed "No." whose own full stop
 *   sits in its clearance, unframed numerals with no counter ("17", "7"), a lone round or wide
 *   capital (O, M, W), and one-character code tokens set apart by spaces;
 * - capitals of one height without both an A and a T shape are not failed as capitals: with
 *   another capital shape ("HELLO THERE") they are only warned about, and with none ("SUMS",
 *   "ZOO", "WOW", most italics, digits about as wide as capitals) they pass unsaid;
 * - Cyrillic and Greek lowercase draw like small capitals, and a shadow or a blur can make Latin
 *   lowercase do so: such good lines can be warned about. Cyrillic and Greek capitals fail like
 *   Latin ones when they hold both an A and a T shape ("ТАМ"), else are only warned about;
 * - capital shapes are not read under 24 px. At 1080 such a line is under the floor even as
 *   lowercase; on a 720 px frame (floor 26.7) capitals of about 17 to 23 px pass unsaid;
 * - text on a dark or mid-grey filled button is not measured: it is never found (on a pale one
 *   it is);
 * - letters that touch make one mark too wide for a glyph, so a line in a tight heavy face (Impact,
 *   Arial Black) can go unfound;
 * - lettering built of plain rects or boxes (a pixel face, a logo made of rectangles) passes the
 *   page lookup as drawn;
 * - a stencil passes it too: a path or a background picture with letter holes, in the ground's
 *   colour, laid over a plain box;
 * - so do letters cut by a picture given as CSS `content:url()`, and by the drop-shadow of a
 *   picture that stands elsewhere;
 * - a canvas or picture in a closed shadow root is not listed by the page and cannot be reached, so
 *   letters it cuts over a box pass as drawn;
 * - glyphs of about 10 px or less can read as solid dots, so such a line can go unfound;
 * - text partly hidden by a mask is measured by the part that shows where no other frame is read (a
 *   still) or where it stays hidden that way for a second on each side.
 */
import type { Film, Format, FormatId } from "@framevise/spec";
import type { PageCopies, PageCopy, Unpaint } from "../jobs/hyperframes.ts";
import { type Exec, localExec } from "../media/exec.ts";
import { frames as decode, probe } from "../media/measure.ts";
import { capitalShape, type Glyph } from "./capitals.ts";
import type { PlacedArea } from "./reading.ts";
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
  /** Its cap if it is all capitals, on a line that may be but is not certainly so. */
  asCapsPx?: number;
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
 * than wide (monospaced capitals and digits do; lowercase is squarer). Proportional capitals are
 * squarer too: their shapes tell them (`capitalShape`).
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
/** Boxes of two frames that share this much of their union stand in one place. */
const SAME_PLACE = 0.5;
/**
 * And hold the same words when this much of the ink of any stretch, at most, has no ink of the
 * other next to it. On the hash map at 1080p a ticket a second later measured at most 0.073, other
 * words drawn in one box at least 0.64. Any change that leaves the ink nearly equal measures less,
 * not only one character swapped for one like it: "ON SALE NOW" to "NO SALE NOW" does. The new
 * words are then counted with the line before them and named only once that one is fixed: a second
 * round, never a pass.
 */
const SAME_INK = 0.1;
/** The rows a line's ink is compared at, its width in proportion. */
const PRINT_ROWS = 24;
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
    });
  }
  return lines.sort((p, q) => p.y - q.y || p.x - q.x);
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
function measure(
  ink: Ink,
  glyphs: readonly Mark[],
): Pick<TextLine, "capPx" | "xPx" | "capRange" | "asCapsPx"> {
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
  let asCapsPx: number | undefined;
  if (tallest <= X_BAND * shortest) {
    // One height on the baseline: a run of capitals and digits, or of lowercase.
    const narrow = median(base.map((m) => height(m) / width(m))) >= CAP_ASPECT;
    if (narrow) return { capPx: tallest };
    // Round capitals stand a little over the cap; the flat ones are most of a line.
    const shapes = new Set(base.map((m) => capitalShape(glyph(ink, m))));
    // A line cut by the frame's edge measures short, so its height is never certain.
    const cut = glyphs.some(
      (m) => m.x0 === 0 || m.y0 === 0 || m.x1 >= ink.w - 1 || m.y1 >= ink.h - 1,
    );
    if (!cut && shapes.has("A") && shapes.has("T")) return { capPx: median(heights) };
    shapes.delete(undefined);
    if (shapes.size > 0) asCapsPx = median(heights);
    xPx = median(heights);
    capitals = [];
  } else {
    xPx = median(heights.filter((v) => v >= shortest && v <= X_BAND * shortest));
    capitals = base.filter((m) => height(m) > X_BAND * shortest && !stemTopped(ink, m, xPx));
  }
  if (capitals.length > 0) return { capPx: Math.max(...capitals.map(height)), xPx };
  const capRange: [number, number] = [round(xPx * CAP_PER_X.min), round(xPx * CAP_PER_X.max)];
  return { xPx, capRange, ...(asCapsPx === undefined ? {} : { asCapsPx }) };
}

/** A mark's own pixels, without its neighbours'. */
function glyph(ink: Ink, m: Mark): Glyph {
  return {
    w: width(m),
    h: height(m),
    on: (x, y) => x >= 0 && x < width(m) && ink.owner[(m.y0 + y) * ink.w + m.x0 + x] === m.id,
    counter: () => hasCounter(ink, m),
  };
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

/** Whether a page's words hold capitals or digits and no lowercase, so that they set the cap. */
const allCapitals = (words: string) => /[\p{Lu}\p{N}]/u.test(words) && !/\p{Ll}/u.test(words);

/**
 * How many times larger a line must be to reach `floor`, from the height measured on it and the cap
 * that height stands for, rounded up so that the first correction is large enough. A very small
 * height is measured a pixel more or less of what it is, so it is counted a pixel short.
 */
const timesLarger = (floor: number, px: number, capPerPx = 1) =>
  Math.ceil((floor / ((px < floor / 2 ? px - 1 : px) * capPerPx)) * 10 - 1e-9) / 10;

/** What a line under the floor needs; `words` are its page's, when it gave them. */
function needed(l: TextLine, floor: number, words: string): string {
  if (l.capPx !== undefined) return `, must be ${timesLarger(floor, l.capPx)} times larger`;
  const x = l.xPx ?? 0;
  const capitals = timesLarger(floor, x);
  // With no capital known on screen the height measured is the x-height; else it may be the cap.
  if (allCapitals(words)) return `, must be ${capitals} times larger`;
  const lowercase = timesLarger(floor, x, CAP_PER_X.max);
  return `, must be ${lowercase} times larger, ${capitals} if it has capitals or digits`;
}

/** A line as the report names it, with its headroom over the floor. */
function described(l: TextLine, floor: number, passed = false, words = ""): string {
  const where = `at ${l.x},${l.y} (${l.w}x${l.h}, ${l.glyphs} glyph${l.glyphs === 1 ? "" : "s"})`;
  // A pass within the raster tolerance has no headroom, not a negative one.
  const cap = upperCap(l);
  if (cap === 0) return `size not measured ${where}`;
  const headroom = Math.max(round(cap - floor), passed ? 0 : -Infinity);
  const sign = headroom >= 0 ? "+" : "";
  const needs = headroom < 0 ? needed(l, floor, words) : "";
  if (l.capPx !== undefined) return `${l.capPx} px cap ${where}, ${sign}${headroom} px${needs}`;
  const [low, high] = l.capRange ?? [0, 0];
  return `no cap on screen ${where}: x-height ${l.xPx} px allows a cap of ${low}-${high} px, ${sign}${headroom} px at most${needs}`;
}

/** A line's box as ink and ground, `PRINT_ROWS` rows high. */
interface Print {
  cols: number;
  cells: Uint8Array;
}

/** A thing under the floor as the frames read so far have seen it. */
interface Sighting {
  /** Its smallest sighting, the one a finding describes, and that sighting's frame. */
  worst: TextLine;
  at: number;
  /** Its box and ink on the last frame it was seen on. */
  box: TextLine;
  ink: Print;
  first: number;
  last: number;
  frames: number;
  /** Every sighting on the frames read, any of which may be where it rests. */
  samples: { at: number; line: TextLine }[];
}

/** The share of their union two boxes have in common. */
function overlap(a: TextLine, b: TextLine): number {
  const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  const h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  const both = Math.max(0, w) * Math.max(0, h);
  return both / (a.w * a.h + b.w * b.h - both);
}

/**
 * The box of `l` on a frame `width` wide, averaged to `cols` cells across. A cell is ink when it is
 * on the side of the middle tone that fewer cells are on, so light on dark reads as dark on light.
 */
function print(rgb: Uint8Array, width: number, l: TextLine, cols: number): Print {
  const luma = new Float64Array(cols * PRINT_ROWS);
  for (let j = 0; j < 3 * PRINT_ROWS; j++)
    for (let i = 0; i < 3 * cols; i++) {
      const x = l.x + Math.floor(((i + 0.5) * l.w) / (3 * cols));
      const y = l.y + Math.floor(((j + 0.5) * l.h) / (3 * PRINT_ROWS));
      const p = 3 * (y * width + x);
      const k = Math.floor(j / 3) * cols + Math.floor(i / 3);
      const tone = 0.299 * (rgb[p] ?? 0) + 0.587 * (rgb[p + 1] ?? 0) + 0.114 * (rgb[p + 2] ?? 0);
      luma[k] = (luma[k] ?? 0) + tone / 9;
    }
  let low = 255;
  let high = 0;
  for (const v of luma) {
    low = Math.min(low, v);
    high = Math.max(high, v);
  }
  const middle = (low + high) / 2;
  let dark = 0;
  for (const v of luma) if (v < middle) dark++;
  const inkIsDark = 2 * dark <= luma.length;
  return { cols, cells: Uint8Array.from(luma, (v) => (v < middle === inkIsDark ? 1 : 0)) };
}

/**
 * Whether two prints of one width hold the same words: laid over each other at their best, no
 * stretch half a line high in length has more than `SAME_INK` of its ink with none of the other's
 * within a cell of it.
 */
function sameInk(a: Print, b: Print): boolean {
  for (let dy = -1; dy <= 1; dy++)
    for (let dx = -2; dx <= 2; dx++) if (unmatched(a, b, dx, dy) <= SAME_INK) return true;
  return false;
}

/** The most of any stretch's ink that has no ink of the other near, `b` moved by `dx`, `dy`. */
function unmatched(a: Print, b: Print, dx: number, dy: number): number {
  const { cols } = a;
  const on = (p: Print, x: number, y: number) =>
    x >= 0 && y >= 0 && x < cols && y < PRINT_ROWS && p.cells[y * cols + x] === 1;
  const near = (p: Print, x: number, y: number) => {
    for (let j = -1; j <= 1; j++)
      for (let i = -1; i <= 1; i++) if (on(p, x + i, y + j)) return true;
    return false;
  };
  const lost = new Uint32Array(cols);
  const all = new Uint32Array(cols);
  for (let y = 0; y < PRINT_ROWS; y++)
    for (let x = 0; x < cols; x++) {
      if (on(a, x, y)) {
        all[x] = (all[x] ?? 0) + 1;
        if (!near(b, x + dx, y + dy)) lost[x] = (lost[x] ?? 0) + 1;
      }
      if (on(b, x, y)) {
        all[x] = (all[x] ?? 0) + 1;
        if (!near(a, x - dx, y - dy)) lost[x] = (lost[x] ?? 0) + 1;
      }
    }
  const stretch = PRINT_ROWS / 2;
  let most = 0;
  for (let from = 0; ; from += stretch / 2) {
    const to = Math.min(cols, from + stretch);
    let missing = 0;
    let ink = 0;
    for (let x = Math.max(0, to - stretch); x < to; x++) {
      missing += lost[x] ?? 0;
      ink += all[x] ?? 0;
    }
    // A stretch with little ink (a gap) does not decide by a cell or two.
    most = Math.max(most, missing / Math.max(ink, PRINT_ROWS));
    if (to === cols) return most;
  }
}

/** Adds one frame's line to the thing that stands in its place with its ink, or as a new one. */
function sight(
  seen: Sighting[],
  line: TextLine,
  frame: number,
  rgb: Uint8Array,
  width: number,
): void {
  const s = seen.find(
    (o) =>
      o.last !== frame &&
      overlap(o.box, line) >= SAME_PLACE &&
      sameInk(o.ink, print(rgb, width, line, o.ink.cols)),
  );
  const cols = Math.max(1, Math.round((PRINT_ROWS * line.w) / line.h));
  const ink = print(rgb, width, line, cols);
  if (!s) {
    seen.push({
      worst: line,
      at: frame,
      box: line,
      ink,
      first: frame,
      last: frame,
      frames: 1,
      samples: [{ at: frame, line }],
    });
    return;
  }
  if (upperCap(line) < upperCap(s.worst)) {
    s.worst = line;
    s.at = frame;
  }
  s.box = line;
  s.ink = ink;
  s.last = frame;
  s.frames++;
  s.samples.push({ at: frame, line });
}

const seenOn = (s: Sighting) =>
  s.frames > 1 ? `, seen on ${s.frames} frames from frame ${s.first} to frame ${s.last}` : "";

/** One finding for each frame on which something is at its smallest. */
function byFrame(
  seen: readonly Sighting[],
  format: FormatId,
  said: (s: Sighting) => string,
  floor: string,
): Finding[] {
  const frames = [...new Set(seen.map((s) => s.at))].sort((p, q) => p - q);
  return frames.map((frame) => ({
    ok: false,
    subject: `frame ${frame}`,
    format,
    message: `${seen
      .filter((s) => s.at === frame)
      .map(said)
      .join("; ")}; ${floor}`,
  }));
}

/** Seconds as `m:ss`, the time a person looks for. */
const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

/** How far apart, in seconds, the frames are that say whether a line is at rest, and how many. */
const REST_STEP = 1 / 6;
const REST_STEPS = 6;
/** The most frames one decoding pass holds, to spare the disk. */
const REST_BATCH = 48;

/** Whether `b`, on another frame, is the line `a` with more or less of its height showing. */
function sameLine(a: TextLine, b: TextLine): boolean {
  const lapY = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  return (
    lapY > 0 &&
    Math.abs(a.x - b.x) <= a.h / 2 &&
    Math.abs(a.w - b.w) <= Math.max(a.h / 2, 0.15 * a.w) &&
    Math.abs(a.glyphs - b.glyphs) <= 1
  );
}

/**
 * The lines judged at rest: each takes the fullest height it grows to within a second on either
 * side. Only a line that is growing a moment away is followed further, so a line at rest costs two
 * frames. One that grows large enough and settles too small (an overshoot) is judged where it
 * rests: on the first sighting that is `under` the floor and as high a moment before and after.
 */
async function atRest(
  seen: readonly Sighting[],
  file: string,
  count: number,
  fps: number,
  under: (l: TextLine) => boolean,
  exec: Exec,
): Promise<Sighting[]> {
  const step = Math.max(1, Math.round(fps * REST_STEP));
  const lines = new Map<number, TextLine[]>();
  const read = async (wanted: number[]) => {
    const list = [...new Set(wanted)].filter((f) => f >= 0 && f < count && !lines.has(f));
    for (let i = 0; i < list.length; i += REST_BATCH) {
      const batch = list.slice(i, i + REST_BATCH);
      const decoded = await decode(file, batch, exec);
      try {
        for (const f of batch) lines.set(f, textLines(decoded.read(f), decoded.w, decoded.h));
      } finally {
        decoded.close();
      }
    }
  };
  let following = seen.flatMap((s) => [
    { s, from: s.at, way: -1, line: s.worst },
    { s, from: s.at, way: 1, line: s.worst },
  ]);
  for (let n = 1; n <= REST_STEPS && following.length > 0; n++) {
    await read(following.map((f) => f.from + f.way * n * step));
    following = following.flatMap((f) => {
      const next = lines.get(f.from + f.way * n * step)?.find((l) => sameLine(f.line, l));
      if (!next || next.h <= f.line.h + 1) return [];
      // By height: a line half shown reads as lowercase, which allows a taller cap than it has.
      if (next.h > f.s.worst.h) {
        f.s.worst = next;
        f.s.at = f.from + f.way * n * step;
      }
      return [{ ...f, line: next }];
    });
  }
  const cleared = seen.filter((s) => !under(s.worst));
  const low = cleared.flatMap((s) => s.samples.filter((p) => under(p.line)));
  await read(low.flatMap((p) => [p.at - step, p.at + step]));
  const rests = ({ at, line }: { at: number; line: TextLine }) =>
    [at - step, at + step]
      .filter((f) => f >= 0 && f < count)
      .every((f) => lines.get(f)?.some((l) => sameLine(line, l) && Math.abs(l.h - line.h) <= 1));
  for (const s of cleared) {
    const rest = s.samples.find((p) => under(p.line) && rests(p));
    if (rest) {
      s.worst = rest.line;
      s.at = rest.at;
    }
  }
  // Two sightings of one line, one of them caught half shown, now stand as one.
  const rested = new Map(seen.map((s) => [`${s.at} ${s.worst.x} ${s.worst.y} ${s.worst.w}`, s]));
  return [...rested.values()];
}

/** A pixel whose luma moves this far between a frame and its copy has changed. */
const CHANGED = 32;
/** A place is text when this share of its ink changes with the text unpainted. */
const TEXT_SHARE = 0.05;
/** A drawing is gone when this share of its ink changes with the shapes unpainted. */
const GONE_SHARE = 0.9;
/** A copy matches its frame when no more than this share of what lies elsewhere changed. */
const ELSEWHERE_SHARE = 0.0005;

type Box = Pick<TextLine, "x" | "y" | "w" | "h">;

interface Picture {
  rgb: Uint8Array;
  w: number;
  h: number;
}

const luma = ({ rgb }: Picture, i: number) =>
  0.299 * (rgb[3 * i] ?? 0) + 0.587 * (rgb[3 * i + 1] ?? 0) + 0.114 * (rgb[3 * i + 2] ?? 0);

/** The pixels of a box's ink (far from the box's most common tone), and its range of tones. */
function inkOf(p: Picture, box: Box): { ink: number[]; ground: number; range: number } {
  const tones: number[] = [];
  const counts = new Uint32Array(256);
  for (let y = box.y; y < box.y + box.h; y++)
    for (let x = box.x; x < box.x + box.w; x++) {
      const tone = Math.round(luma(p, y * p.w + x));
      tones.push(tone);
      counts[tone] = (counts[tone] ?? 0) + 1;
    }
  let ground = 0;
  for (let v = 1; v < 256; v++) if ((counts[v] ?? 0) > (counts[ground] ?? 0)) ground = v;
  const ink: number[] = [];
  let low = 255;
  let high = 0;
  for (const [k, tone] of tones.entries()) {
    low = Math.min(low, tone);
    high = Math.max(high, tone);
    if (Math.abs(tone - ground) > INK_CONTRAST) {
      ink.push((box.y + Math.floor(k / box.w)) * p.w + box.x + (k % box.w));
    }
  }
  return { ink, ground, range: high - low };
}

const changed = (a: Picture, b: Picture, i: number) => Math.abs(luma(a, i) - luma(b, i)) > CHANGED;

/** A box of the CLI's element list in pixels. */
const pixels = ([x0 = 0, y0 = 0, x1 = 0, y1 = 0]: readonly number[], p: Picture): Box => ({
  x: Math.floor(x0 * p.w),
  y: Math.floor(y0 * p.h),
  w: Math.ceil((x1 - x0) * p.w),
  h: Math.ceil((y1 - y0) * p.h),
});

const meets = (a: Box, b: Box) =>
  a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

/** The margin round a box that may hold a stroke or a shadow of its letters. */
const margin = (b: Box) => 8 + Math.ceil(b.h / 2);

/**
 * Whether a copy has ink round a line where its frame had none. Unpainting only takes ink away, so
 * such a copy drew something elsewhere.
 */
function appeared(frame: Picture, copy: Picture, line: Box): boolean {
  const { ink, ground } = inkOf(frame, line);
  const marked = (p: Picture, i: number) => Math.abs(luma(p, i) - ground) > INK_CONTRAST;
  const pad = margin(line);
  let fresh = 0;
  for (let y = Math.max(0, line.y - pad); y < Math.min(frame.h, line.y + line.h + pad); y++)
    for (let x = Math.max(0, line.x - pad); x < Math.min(frame.w, line.x + line.w + pad); x++) {
      const i = y * frame.w + x;
      if (changed(frame, copy, i) && marked(copy, i) && !marked(frame, i)) fresh++;
    }
  return fresh > limit(ink, line);
}

/**
 * The most pixels that may differ on a line without saying anything: a share of its ink, and for a
 * speck half its height, so that no pixel or two decides.
 */
const limit = (ink: readonly number[], line: Box) => Math.max(TEXT_SHARE * ink.length, line.h / 2);

/** Whether a copy differs from its frame outside the judged lines and the text its page lists. */
function otherwiseDrawn(frame: Picture, copy: PageCopy, lines: readonly Box[]): boolean {
  const known = new Uint8Array(frame.w * frame.h);
  const texts = copy.elements.filter((e) => e.kind !== "media").map((e) => pixels(e.box, frame));
  for (const b of [...lines, ...texts]) {
    const pad = margin(b);
    for (let y = Math.max(0, b.y - pad); y < Math.min(frame.h, b.y + b.h + pad); y++) {
      const from = y * frame.w + Math.max(0, b.x - pad);
      known.fill(1, from, y * frame.w + Math.min(frame.w, b.x + b.w + pad));
    }
  }
  let other = 0;
  for (let i = 0; i < known.length; i++) if (!known[i] && changed(frame, copy, i)) other++;
  return other > ELSEWHERE_SHARE * known.length;
}

/**
 * The note on a line that could not be told because the frame's page was not seen: no copy of it,
 * or one that does not match. A still is not passed on it.
 */
export const PAGE_UNSEEN = "page not seen";

/** What the page says a line under the floor is. */
type Says =
  | { is: "text"; words: string }
  | { is: "drawn" }
  /** `of` tells apart two pictures that give the same reason. */
  | { is: "untold"; why: string; of?: string; unseen?: true };

/** Whether a plain copy of a frame's page is that frame, over all of it and on each line. */
function sameFrame(frame: Picture, plain: PageCopy, lines: readonly Box[]): boolean {
  if (plain.w !== frame.w || plain.h !== frame.h) return false;
  let other = 0;
  for (let i = 0; i < frame.w * frame.h; i++) if (changed(frame, plain, i)) other++;
  return (
    other <= ELSEWHERE_SHARE * frame.w * frame.h &&
    lines.every((line) => {
      const { ink } = inkOf(frame, line);
      const gone = ink.filter((i) => changed(frame, plain, i)).length;
      return gone <= limit(ink, line) && !appeared(frame, plain, line);
    })
  );
}

const NOT_ALIKE = "the page drawn again does not match the frame";

/** A text's words as the report names them. */
const cut = (words: string) => (words.length > 60 ? `${words.slice(0, 59)}…` : words);

/** Whether the page's tool cut a label: one over 120 comes as its first 119 and an ellipsis. */
const toolCut = (label: string) => label.length === 120 && label.endsWith("…");

/** The labels the page lists where a line stands, as its tool gives them. */
function labelsAt(frame: Picture, copy: PageCopy, line: Box): string[] {
  const at = copy.elements.filter((e) => e.kind === "text" && meets(pixels(e.box, frame), line));
  return at.flatMap((e) => (e.label ? [e.label] : []));
}

/**
 * The words the page lists where a line stands. Two texts alike up to where the tool cuts read as
 * one, and ink cannot tell them apart: on real renders some different endings left less ink
 * unmatched than one sentence drifting did, and a wiped or wrapped sentence far more than either.
 */
const wordsAt = (frame: Picture, copy: PageCopy, line: Box) =>
  labelsAt(frame, copy, line).join(" ");

type Copy = PageCopy | { why: string };

const unseen = (why: string): Says => ({ is: "untold", why, unseen: true });

const SURVIVES = "it may be a path, a picture or a canvas, which could hold letters";

/** A doubt that names the canvas, picture or video standing on a line. */
const standing = ({ tag, box }: PageCopy["elements"][number]): Says => ({
  is: "untold",
  why: `a ${tag} stands there`,
  of: box.join(),
});

/** The elements a copy's page lists where a line stands. */
const listedOn = (copy: PageCopy, frame: Picture, line: Box) =>
  copy.elements.filter((e) => meets(pixels(e.box, frame), line));

const isPicture = ({ tag }: PageCopy["elements"][number]) => /^(canvas|img|video)$/.test(tag);

/**
 * Where a box holds marks: 1 lighter than its ground, -1 darker, 0 ground.
 */
function marksOf(p: Picture, box: Box): Int8Array {
  const { ground } = inkOf(p, box);
  const out = new Int8Array(box.w * box.h);
  for (let y = 0; y < box.h; y++)
    for (let x = 0; x < box.w; x++) {
      const off = luma(p, (box.y + y) * p.w + box.x + x) - ground;
      out[y * box.w + x] = Math.abs(off) > INK_CONTRAST ? Math.sign(off) : 0;
    }
  return out;
}

/**
 * Whether a copy holds the marks of a line where the frame does, and no others, whatever ground it
 * gives them: a mark has no like one within a pixel of it in no more than `most` places.
 */
function sameMarks(frame: Picture, copy: Picture, line: Box, most: number): boolean {
  const near = (marks: Int8Array, x: number, y: number, like: number) => {
    for (let yy = Math.max(0, y - 1); yy <= Math.min(line.h - 1, y + 1); yy++)
      for (let xx = Math.max(0, x - 1); xx <= Math.min(line.w - 1, x + 1); xx++)
        if (marks[yy * line.w + xx] === like) return true;
    return false;
  };
  const before = marksOf(frame, line);
  const after = marksOf(copy, line);
  let alone = 0;
  for (let y = 0; y < line.h; y++)
    for (let x = 0; x < line.w; x++) {
      const was = before[y * line.w + x] as number;
      const is = after[y * line.w + x] as number;
      if (was !== 0 && !near(after, x, y, was)) alone++;
      else if (is !== 0 && !near(before, x, y, is)) alone++;
    }
  return alone <= most;
}

/** One frame under judgement, and the copies of its page drawn so far. */
interface Page {
  frame: Picture;
  /** The lines under the floor on it. */
  lines: TextLine[];
  copies: Partial<Record<Unpaint, Copy>>;
  /** Whether the text copy differs elsewhere, or has ink beside a line where there was none. */
  unlike?: boolean;
  /** What the text copy is then held against: the plain copy, if it is the frame. */
  held?: Picture | null;
}

/**
 * What a line under the floor is, by its frame's page, in one order: the text copy, then the shapes
 * copy, then, for what that one cleared, the canvas or picture over it. Or the copy still needed to
 * say.
 */
function judged(line: TextLine, page: Page): Says | Unpaint {
  const { frame, lines, copies } = page;
  const sized = (c: Copy): Says | undefined => {
    if ("why" in c) return unseen(c.why);
    return c.w !== frame.w || c.h !== frame.h ? unseen(NOT_ALIKE) : undefined;
  };
  const text = copies.text;
  if (!text) return "text";
  const noText = sized(text);
  if (noText || "why" in text) return noText as Says;
  page.unlike ??= lines.some((l) => appeared(frame, text, l)) || otherwiseDrawn(frame, text, lines);
  // Nothing is called text or drawing on a copy that drew otherwise than what it is held to.
  if (page.unlike && page.held === undefined) {
    const plain = copies.none;
    if (!plain) return "none";
    page.held = !("why" in plain) && sameFrame(frame, plain, lines) ? plain : null;
  }
  const against = page.unlike ? page.held : frame;
  if (!against) return unseen(NOT_ALIKE);
  const { ink } = inkOf(frame, line);
  const gone = (copy: Picture) => ink.filter((i) => changed(against, copy, i)).length;
  const meeting = listedOn(text, frame, line);
  const listed = meeting.some((e) => e.kind === "text");
  // Ink beside the line that was not there is a halo's art where the page lists text.
  const fresh = appeared(against, text, line);
  if (gone(text) > TEXT_SHARE * ink.length && (!fresh || listed)) {
    return { is: "text", words: wordsAt(frame, text, line) };
  }
  if (fresh) return unseen(NOT_ALIKE);
  const picture = meeting.find(isPicture);
  if (!picture && listed) {
    return { is: "untold", why: "the page has text there that would not unpaint" };
  }
  const shapes = copies.shapes;
  if (!shapes) return "shapes";
  if ("why" in shapes) return unseen(shapes.why);
  const flat = inkOf(shapes, line).range <= INK_CONTRAST;
  if (!flat || gone(shapes) < GONE_SHARE * ink.length || listed) {
    return picture ? standing(picture) : { is: "untold", why: SURVIVES };
  }
  if (!picture) return { is: "drawn" };
  // Letters a canvas leaves or cuts over a box go with the box: without it the marks must stand.
  const bare = copies.pictures;
  if (!bare) return "pictures";
  if ("why" in bare) return unseen(bare.why);
  const hidden = !listedOn(bare, frame, line).some(isPicture);
  // A pixel's leeway is already given, so no share of a long line's ink: half its height at most.
  return hidden && sameMarks(against, bare, line, line.h / 2) ? { is: "drawn" } : standing(picture);
}

/**
 * What each line under the floor is, by its frame's page; the lines of one frame share its copies,
 * and a copy is drawn once for all the frames that need it.
 */
async function lookedUp(
  seen: readonly Sighting[],
  page: PageCopies,
  read: (frame: number) => Picture,
  exec: Exec,
  /** Hears of what a copy was made without. */
  leftOut: Set<string>,
): Promise<Map<Sighting, Says>> {
  const says = new Map<Sighting, Says>();
  const pages = new Map<number, Page>();
  for (const { at, worst } of seen) {
    const known = pages.get(at) ?? { frame: read(at), lines: [], copies: {} };
    known.lines.push(worst);
    pages.set(at, known);
  }
  let open = [...seen];
  while (open.length > 0) {
    const wanted = new Map<Unpaint, Set<number>>();
    open = open.filter((s) => {
      const said = judged(s.worst, pages.get(s.at) as Page);
      if (typeof said !== "string") {
        says.set(s, said);
        return false;
      }
      wanted.set(said, (wanted.get(said) ?? new Set()).add(s.at));
      return true;
    });
    for (const [unpaint, asked] of wanted) {
      const frames = [...asked];
      const drawn = await page(unpaint, frames, exec);
      for (const [i, f] of frames.entries()) {
        const copy = drawn[i] ?? { why: "no frame was drawn" };
        if (!("why" in copy) && copy.leftOut) leftOut.add(copy.leftOut);
        (pages.get(f) as Page).copies[unpaint] = copy;
      }
    }
  }
  return says;
}

/** The most places a doubt names before it counts the rest. */
const NAMED_PLACES = 10;

/**
 * What the page could not tell from text: one finding for the lines of a frame with one reason (and
 * one picture), naming their places, the smallest first and those with no size last. A still has no
 * time to name.
 */
function untold(
  seen: readonly Sighting[],
  says: ReadonlyMap<Sighting, Says>,
  format: FormatId,
  floor: number,
  time: Time,
): Finding[] {
  const groups = new Map<string, Sighting[]>();
  for (const s of seen) {
    const said = says.get(s);
    if (said?.is !== "untold") continue;
    const key = [s.at, said.why, said.of].join("\0");
    groups.set(key, [...(groups.get(key) ?? []), s]);
  }
  const size = (s: Sighting) => upperCap(s.worst) || Number.POSITIVE_INFINITY;
  return [...groups.values()].map((group) => {
    const s = group[0] as Sighting;
    const said = says.get(s) as Extract<Says, { is: "untold" }>;
    const many = group.length > 1;
    const places = [...group]
      .sort((a, b) => size(a) - size(b))
      .slice(0, NAMED_PLACES)
      .map((o) => `${described(o.worst, floor)}${seenOn(o)}`);
    const more = group.length - places.length;
    if (more > 0) places.push(`and ${more} more line${more === 1 ? "" : "s"}`);
    const at = time(s.at);
    const message =
      `could not tell${at ? ` at ${at}` : ""} whether ` +
      `${many ? `these ${group.length} lines are` : "this is"} text: ${said.why}. ` +
      `If ${many ? "they are, they are" : "it is, it is"} too small: ` +
      `${places.join("; ")}; the floor is ${floor} px cap`;
    const unread = group.some((o) => (says.get(o) as typeof said).unseen);
    const note = unread ? { note: PAGE_UNSEEN } : {};
    return { ok: null, subject: `frame ${s.at}`, format, message, ...note };
  });
}

/** The most doubtful lines whose times the warning names. */
const WARNED_TIMES = 10;

/** The time a person looks for a frame at; a still has none. */
type Time = (frame: number) => string | undefined;

/** One warning for the lines that are under the floor only if they are all capitals. */
function warning(
  doubtful: readonly Sighting[],
  format: FormatId,
  floor: number,
  time: Time,
): Finding[] {
  const [first] = doubtful;
  if (!first) return [];
  const { x, y, capPx } = first.worst;
  const others = doubtful.length - 1;
  const start = time(first.at);
  const times = doubtful.slice(1, WARNED_TIMES).flatMap((s) => time(s.at) ?? []);
  const unnamed = others - times.length;
  const at = times.length
    ? `, at ${times.join(", ")}${unnamed > 0 ? ` and ${unnamed} other times` : ""}`
    : "";
  const more = others ? ` (and ${others} more such line${others === 1 ? "" : "s"}${at})` : "";
  const message =
    `${start ? `at ${start} ` : ""}a line at ${x},${y} may be under the ${floor} px floor, if it ` +
    `is all capitals: ${capPx} px${more}. Russian and Greek lowercase often reads this way`;
  return [{ ok: true, subject: `frame ${first.at}`, format, message, note: "not certain" }];
}

/** Whether the whole of a line lies inside an area. */
const holds = (box: PlacedArea["box"], l: TextLine) =>
  l.x >= box.x && l.y >= box.y && l.x + l.w <= box.x + box.w && l.y + l.h <= box.y + box.h;

/** The most words one area's line in the report names before it counts the rest. */
const NAMED_WORDS = 20;

/**
 * How many different texts the lines are. A moving screen shows one text in many places, so a line
 * is told by the page's words where it gave them, else by its ink, wherever it stood.
 */
function texts(seen: readonly Sighting[], words: ReadonlyMap<Sighting, string>): number {
  const inked: Print[] = [];
  for (const s of seen) {
    if (words.has(s)) continue;
    if (!inked.some((o) => o.cols === s.ink.cols && sameInk(o, s.ink))) inked.push(s.ink);
  }
  return new Set(seen.flatMap((s) => words.get(s) ?? [])).size + inked.length;
}

/** How many characters two texts begin alike with. */
function alike(a: string, b = ""): number {
  let n = 0;
  while (n < a.length && a[n] === b[n]) n++;
  return n;
}

/**
 * Each text's name, at most 60 characters between its quotes. Texts that the cut would give one name
 * show their start and the part where they leave the nearest of them, and are numbered if even that
 * is the same.
 */
function names(all: readonly string[]): string[] {
  const shared = new Map<string, number>();
  for (const t of all) shared.set(cut(t), (shared.get(cut(t)) ?? 0) + 1);
  // Sorted, the text most alike to one stands beside it.
  const sorted = [...all].sort();
  const place = new Map(sorted.map((t, i) => [t, i]));
  const given = new Map<string, number>();
  return all.map((t) => {
    let name = cut(t);
    if (shared.get(name) !== 1) {
      const i = place.get(t) as number;
      const from = Math.max(alike(t, sorted[i - 1]), alike(t, sorted[i + 1])) - 20;
      const to = from + 39;
      name = `${t.slice(0, 19)}…${t.slice(from, to)}${to < t.length ? "…" : ""}`;
    }
    const n = (given.get(name) ?? 0) + 1;
    given.set(name, n);
    return `${JSON.stringify(name)}${n > 1 ? ` (${n})` : ""}`;
  });
}

/** The most of the reason words were not read for that an area's line gives. */
const WHY_CHARS = 200;

/** The note of an area's finding: what it excused. */
export const SEEN_NOT_READ = "seen, not read: left out of the text floor";

/** One finding per area: what it is for, and what it left out. */
async function listed(
  areas: readonly PlacedArea[],
  left: readonly Sighting[][],
  ground: { format: FormatId; file: string; fps: number; page: PageCopies | undefined },
  exec: Exec,
): Promise<Finding[]> {
  const { format, file, fps, page } = ground;
  const words = new Map<Sighting, string>();
  /** The sightings named by a label the page's tool cut. */
  const short = new Set<Sighting>();
  /** Why a sighting's words could not be read. */
  const unread = new Map<Sighting, string>();
  const asked = [...new Set(left.flat().map((s) => s.at))];
  if (!page) for (const s of left.flat()) unread.set(s, "its page is not there to read them");
  if (page && asked.length > 0) {
    const decoded = await decode(file, asked, exec);
    try {
      const copies = await page("none", asked, exec);
      for (const s of left.flat()) {
        const copy = copies[asked.indexOf(s.at)];
        if (!copy || "why" in copy) unread.set(s, copy?.why ?? "no frame was drawn");
        else {
          const frame = { rgb: new Uint8Array(), w: decoded.w, h: decoded.h };
          const labels = labelsAt(frame, copy, s.worst);
          if (labels.length > 0) words.set(s, labels.join(" "));
          if (labels.some(toolCut)) short.add(s);
        }
      }
    } finally {
      decoded.close();
    }
  }
  return areas.map((area, i) => {
    const { x, y, w, h } = area.box;
    const seen = left[i] ?? [];
    const read = seen.filter((s) => !unread.has(s));
    const failed = seen.filter((s) => unread.has(s));
    const all = [...new Set(seen.flatMap((s) => words.get(s) ?? []))];
    // Those read come first: a text also seen where it could be read is not one that was not.
    const count = texts([...read, ...failed], words);
    // Told by their ink alone, such as letters on a canvas.
    const wordless = texts(read, words) - all.length;
    const notRead = count - all.length - wordless;
    const why = (unread.get(failed.at(-1) as Sighting) ?? "").slice(0, WHY_CHARS);
    const more = all.length - NAMED_WORDS;
    const doubt = seen.some((s) => short.has(s))
      ? "; a text over 120 characters may stand for more than one"
      : "";
    const named = all.length
      ? `, with the words ${names(all).slice(0, NAMED_WORDS).join(", ")}` +
        `${more > 0 ? ` and ${more} more` : ""}` +
        `${wordless > 0 ? ` and ${wordless} the page has no words for` : ""}` +
        `${notRead > 0 ? ` and ${notRead} whose words were not read: ${why}` : ""}${doubt}`
      : count === 0
        ? ""
        : notRead === 0
          ? "; the page lists no words there"
          : wordless === 0
            ? `; words not read: ${why}`
            : `; no words there for ${wordless}, and words not read for ${notRead}: ${why}`;
    const span = `${(area.from / fps).toFixed(2)} s to ${(area.to / fps).toFixed(2)} s`;
    const message =
      `glanceAreas ${area.index} of beat ${area.beat}, ${JSON.stringify(area.reason)}: ` +
      `${x},${y} (${w}x${h}) from ${span} left ${count} different text${count === 1 ? "" : "s"} under the floor out${named}`;
    const subject = `${area.beat} glanceAreas ${area.index}`;
    return { ok: true, subject, format, message, note: SEEN_NOT_READ };
  });
}

/**
 * Each format's text against its lowest floor, on one frame every `every` frames (one a second by
 * default, starting half a second in, away from the cuts). A line fails when its cap (or, with no
 * cap on screen, the most cap its x-height allows) is more than the tolerance under the floor.
 */
export async function checkFloors(
  input: {
    film: Pick<Film, "formats">;
    files: FormatFiles;
    every?: number;
    /** The pages of the files framevise drew itself. */
    pages?: Partial<Record<FormatId, PageCopies>>;
    /** Where small text is seen and not read, in frames of these files. */
    areas?: Partial<Record<FormatId, readonly PlacedArea[]>>;
    /** The files are one frame of the film, a still: its number there, and the film's rate. */
    still?: { frame: number; fps: number };
  },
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
    let small: Sighting[] = [];
    let says = new Map<Sighting, Says>();
    const doubtful: Sighting[] = [];
    const areas = input.areas?.[format] ?? [];
    const left = areas.map((): Sighting[] => []);
    const tally = (l: TextLine) => {
      if (l.capPx === undefined) {
        if (!leastX || upperCap(l) < upperCap(leastX)) leastX = l;
      } else if (!least || l.capPx < (least.capPx ?? 0)) least = l;
    };
    const under = (l: TextLine) => upperCap(l) < floor - RASTER_TOLERANCE_PX;
    try {
      for (const frame of sample) {
        const rgb = decoded.read(frame);
        for (const l of textLines(rgb, decoded.w, decoded.h)) {
          const film = (input.still?.frame ?? 0) + frame;
          const at = areas.findIndex((a) => a.from <= film && film < a.to && holds(a.box, l));
          if (under(l)) sight(left[at] ?? small, l, frame, rgb, decoded.w);
          else {
            tally(l);
            if (at < 0 && (l.asCapsPx ?? floor) < floor - RASTER_TOLERANCE_PX) {
              sight(doubtful, { ...l, capPx: l.asCapsPx as number }, frame, rgb, decoded.w);
            }
          }
          lines++;
          if (l.capPx === undefined) noCap++;
        }
      }
      if (small.length > 0) {
        const rested = await atRest(small, file, v.frames, v.fps, under, exec);
        for (const s of rested) if (!under(s.worst)) tally(s.worst);
        small = rested.filter((s) => under(s.worst));
      }
    } finally {
      decoded.close();
    }
    // The page is asked only for what is under the floor: a clean file costs nothing more.
    const page = input.pages?.[format];
    if (page && small.length > 0) {
      // A line moved to where it rests stands on a frame the sample never held: decode them anew.
      const stood = await decode(
        file,
        small.map((s) => s.at),
        exec,
      );
      try {
        const read = (f: number) => ({ rgb: stood.read(f).slice(), w: stood.w, h: stood.h });
        const leftOut = new Set<string>();
        says = await lookedUp(small, page, read, exec, leftOut);
        // Said whatever was found, so what a page asked for and did not get can be mended.
        for (const message of leftOut) {
          findings.push({ ok: true, subject: "the page's copy", format, message });
        }
      } finally {
        stood.close();
      }
    }
    const named = floorNamed(spec);
    const time: Time = (frame) => (v.frames > 1 ? clock(frame / v.fps) : undefined);
    const doubts = untold(small, says, format, floor, time);
    const drawn = small.filter((s) => says.get(s)?.is === "drawn").length;
    small = small.filter((s) => (says.get(s)?.is ?? "text") === "text");
    const failed = (s: Sighting) => {
      const said = says.get(s);
      const read = said?.is === "text" ? cut(said.words) : "";
      const words = read ? `${JSON.stringify(read)}: ` : "";
      return `${words}${described(s.worst, floor, false, read)}${seenOn(s)}`;
    };
    const failures = byFrame(small, format, failed, named);
    findings.push(...failures, ...doubts, ...warning(doubtful, format, floor, time));
    const fps = input.still?.fps ?? v.fps;
    findings.push(...(await listed(areas, left, { format, file, fps, page }, exec)));
    if (failures.length > 0) continue;
    const measured = least
      ? `the least headroom ${described(least, floor, true)}`
      : "no cap measured";
    const unmeasured = leastX ? `, the least ${described(leastX, floor, true)}` : "";
    const shapes = drawn > 0 ? `; ${drawn} under the floor drawn, not text` : "";
    const message = `${lines} text lines on ${sample.length} frames, ${measured}; ${noCap} with no cap on screen${unmeasured}${shapes}; ${named}`;
    findings.push({ ok: true, subject: file, format, message });
  }
  return report("floors", findings);
}
