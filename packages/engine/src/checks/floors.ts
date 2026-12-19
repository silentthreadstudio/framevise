/**
 * The floors check (A7): text on the rendered frames is no smaller than the format's floor. A
 * design can pass its floor and the render fail it (the lyrics film's 9:16 did), so this reads
 * pixels, not the composition. It finds lines of text as runs of glyph-sized marks that contrast
 * with the background, sit side by side and share their height band, and measures each line's
 * glyph height. Pixels cannot tell a label from code or body text, so every line is held to the
 * lowest floor the format declares: a line under it is under every floor.
 */
import type { BeatFilm, Format } from "@framevise/spec";
import { type Exec, localExec } from "../media/exec.ts";
import { frames as decode, probe } from "../media/measure.ts";
import type { FormatFiles } from "./renders.ts";
import { type CheckReport, entries, type Finding, report } from "./report.ts";

/** A line of text found on a frame, in source pixels. */
export interface TextLine {
  x: number;
  y: number;
  w: number;
  h: number;
  /** How many marks the line holds. */
  glyphs: number;
  /**
   * The line's glyph height: the tallest mark standing on its baseline, so about its cap height
   * (descenders, brackets and quotes leave the baseline and are not counted). A line with no
   * capital or ascender measures its x-height.
   */
  glyphPx: number;
}

/** How far ink sits from the background's luma (0-255) to count as ink. */
const INK_CONTRAST = 64;
/** Marks shorter than this are specks or punctuation, not glyphs. */
const MIN_GLYPH_PX = 6;
/** A line holds at least this many glyphs. */
const MIN_GLYPHS = 3;

interface Mark {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  count: number;
}

/** The lines of text on one frame of RGB bytes, `w` by `h`. */
export function textLines(rgb: Uint8Array, w: number, h: number): TextLine[] {
  const marks = glyphMarks(inkMask(rgb, w, h), w, h);
  const parent = marks.map((_, i) => i);
  const find = (i: number): number => {
    while (parent[i] !== i) {
      parent[i] = parent[parent[i] as number] as number;
      i = parent[i] as number;
    }
    return i;
  };
  const height = (m: Mark) => m.y1 - m.y0 + 1;
  const width = (m: Mark) => m.x1 - m.x0 + 1;
  // Sorted by left edge, a mark only needs to look right until the gap is too wide.
  for (let i = 0; i < marks.length; i++) {
    const a = marks[i] as Mark;
    for (let j = i + 1; j < marks.length; j++) {
      const b = marks[j] as Mark;
      const hMax = Math.max(height(a), height(b));
      const hMin = Math.min(height(a), height(b));
      const gap = b.x0 - a.x1 - 1;
      if (gap > 2 * height(a)) break;
      const overlap = Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0) + 1;
      if (
        gap <= 0.8 * hMax &&
        gap >= -0.5 * Math.min(width(a), width(b)) &&
        overlap >= 0.5 * hMin &&
        hMax <= 2 * hMin
      ) {
        parent[find(j)] = find(i);
      }
    }
  }
  const groups = new Map<number, Mark[]>();
  for (const [i, m] of marks.entries()) {
    const root = find(i);
    groups.set(root, [...(groups.get(root) ?? []), m]);
  }
  const lines: TextLine[] = [];
  for (const group of groups.values()) {
    if (group.length < MIN_GLYPHS) continue;
    const x = Math.min(...group.map((m) => m.x0));
    const y = Math.min(...group.map((m) => m.y0));
    lines.push({
      x,
      y,
      w: Math.max(...group.map((m) => m.x1)) - x + 1,
      h: Math.max(...group.map((m) => m.y1)) - y + 1,
      glyphs: group.length,
      glyphPx: onBaseline(group),
    });
  }
  return lines.sort((p, q) => p.y - q.y || p.x - q.x);
}

/** The tallest mark whose foot sits on the baseline most marks share. */
function onBaseline(group: readonly Mark[]): number {
  const heights = group.map((m) => m.y1 - m.y0 + 1).sort((p, q) => p - q);
  const tolerance = Math.max(2, 0.1 * (heights[heights.length >> 1] ?? 0));
  const near = (a: Mark, b: Mark) => Math.abs(a.y1 - b.y1) <= tolerance;
  let base = group[0] as Mark;
  let most = 0;
  for (const m of group) {
    const count = group.filter((o) => near(m, o)).length;
    if (count > most || (count === most && m.y1 > base.y1)) [base, most] = [m, count];
  }
  return Math.max(...group.filter((m) => near(m, base)).map((m) => m.y1 - m.y0 + 1));
}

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
 * The ink's 8-connected marks that are glyph-shaped: tall enough, no wider than twice their
 * height, well under the frame's height, and not enclosing another mark (a box around a numeral
 * is a frame, not a glyph). Sorted by left edge.
 */
function glyphMarks(ink: Uint8Array, w: number, h: number): Mark[] {
  const seen = new Uint8Array(w * h);
  const stack = new Int32Array(w * h);
  const all: Mark[] = [];
  for (let start = 0; start < w * h; start++) {
    if (!ink[start] || seen[start]) continue;
    const m: Mark = { x0: w, y0: h, x1: 0, y1: 0, count: 0 };
    let top = 0;
    stack[top++] = start;
    seen[start] = 1;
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
          if (nx < 0 || nx >= w || seen[q] || !ink[q]) continue;
          seen[q] = 1;
          stack[top++] = q;
        }
      }
    }
    const mh = m.y1 - m.y0 + 1;
    const mw = m.x1 - m.x0 + 1;
    if (mh >= MIN_GLYPH_PX && mh <= h / 5 && mw <= 2 * mh) all.push(m);
  }
  const encloses = (a: Mark, b: Mark) =>
    a !== b && a.x0 < b.x0 && a.y0 < b.y0 && a.x1 > b.x1 && a.y1 > b.y1;
  return all.filter((a) => !all.some((b) => encloses(a, b))).sort((p, q) => p.x0 - q.x0);
}

/** The lowest floor a format declares, px. */
export function lowestFloor(format: Format): number {
  const { textPx, labelCapPx, codePx } = format.floors;
  return Math.min(textPx, labelCapPx, codePx ?? Number.POSITIVE_INFINITY);
}

/**
 * Each format's text against its lowest floor, on one frame every `every` frames (one a second by
 * default, starting half a second in, away from the cuts).
 */
export async function checkFloors(
  input: { film: BeatFilm; files: FormatFiles; every?: number },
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
    let smallest = Number.POSITIVE_INFINITY;
    let failed = false;
    try {
      for (const frame of sample) {
        const found = textLines(decoded.read(frame), decoded.w, decoded.h);
        lines += found.length;
        for (const l of found) smallest = Math.min(smallest, l.glyphPx);
        const under = found.filter((l) => l.glyphPx < floor);
        if (under.length === 0) continue;
        failed = true;
        findings.push({
          ok: false,
          subject: `frame ${frame}`,
          format,
          message: `${under.map((l) => `${l.glyphPx} px line at ${l.x},${l.y} (${l.w}x${l.h}, ${l.glyphs} glyphs)`).join("; ")}; the floor is ${floor} px`,
        });
      }
    } finally {
      decoded.close();
    }
    if (!failed) {
      findings.push({
        ok: true,
        subject: file,
        format,
        message: `${lines} text lines on ${sample.length} frames, the smallest ${Number.isFinite(smallest) ? `${smallest} px` : "none"}; the floor is ${floor} px`,
      });
    }
  }
  return report("floors", findings);
}
