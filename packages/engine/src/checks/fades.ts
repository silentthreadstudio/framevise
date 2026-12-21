/**
 * Opaque boxes during fades (lab round 7 § 5): panels turned into black rectangles mid-fade, and
 * the blank check missed them because the frame was not all black. This check samples every frame
 * inside each transition and fails one where a large region is a flat dark (or light) box that
 * is no mix of what the two ends of the transition show there.
 */
import type { Film } from "@framevise/spec";
import { toFrame } from "../cues/index.ts";
import { type Exec, localExec } from "../media/exec.ts";
import { probe, REGION_SIDE, type RegionFrames, regionFrames } from "../media/measure.ts";
import type { FormatFiles } from "./renders.ts";
import { type CheckReport, entries, type Finding, report, span } from "./report.ts";

/**
 * A transition: film seconds `[from, to)`, as intended black and intended stills are. The frame
 * at `from` is its start state and the frame at `to`, the first after it, its end state; a
 * transition that runs to the file's end takes its last frame as the end state. The frames
 * between the two are judged.
 */
export interface Transition {
  from: number;
  to: number;
}

/** A region is read in square cells of this many px of the `REGION_SIDE` (60 px at 1080p). */
export const BOX_CELL = 8;
/**
 * A cell is near-uniform when its darkest and lightest px differ by at most this, of 255. It is a
 * box only when it is no mix of what the transition's ends show there: its mean Y, U or V lies
 * more than this outside the two ends' means. A fade or a crossfade mixes the ends, so its means
 * lie between theirs; a deep blue or violet card, as dark as black in luma, that turns black
 * leaves its chroma, and a panel that turns black leaves both ends' luma. A panel that fades out
 * to the background and back in leaves its content's luma too, and fails as a box of the
 * background's tone.
 */
export const BOX_SPREAD = 8;
/**
 * A near-uniform cell is dark when its lightest px is at most this, light when its darkest is at
 * least 255 minus it: a black box, the hash map's paper (233) and white alike.
 */
export const BOX_TONE = 48;
/**
 * The share of the frame a box must cover, as one run of side-by-side cells, to fail. Calibrated
 * on the hash map's 1080p masters, judging every 0.5 s and 1 s of the film, starting every 0.1 s
 * and cuts included, as a transition: the largest box covers 1.5 % (1:1; 0.7 % in 16:9, 0.2 % in
 * 9:16), the paper showing where a drawing moved away and another arrived. A box is counted in
 * whole cells, so a panel off the cell grid loses about a cell along each edge: the floor is a
 * panel of about 5 % of the frame. At 1080p a 430 x 240 panel (5.0 %) turning black measures
 * 4.2-4.9 % and is caught; a smaller one can be missed.
 */
export const BOX_SHARE = 0.04;

const NONE = 0;
const DARK = 1;
const LIGHT = 2;

/** A frame's cells, row by row: each one's tone (`NONE` unless near-uniform) and mean Y, U and V. */
interface Cells {
  tone: Uint8Array;
  mean: [Float32Array, Float32Array, Float32Array];
}

function cells(yuv: Uint8Array, w: number, h: number): Cells {
  const [cols, rows] = [Math.ceil(w / BOX_CELL), Math.ceil(h / BOX_CELL)];
  const n = cols * rows;
  const out: Cells = {
    tone: new Uint8Array(n),
    mean: [new Float32Array(n), new Float32Array(n), new Float32Array(n)],
  };
  for (let cy = 0; cy < rows; cy++) {
    for (let cx = 0; cx < cols; cx++) {
      let [lo, hi, count] = [255, 0, 0];
      const sums = [0, 0, 0];
      for (let y = cy * BOX_CELL; y < Math.min(h, (cy + 1) * BOX_CELL); y++) {
        for (let x = cx * BOX_CELL; x < Math.min(w, (cx + 1) * BOX_CELL); x++) {
          const v = yuv[y * w + x] as number;
          lo = Math.min(lo, v);
          hi = Math.max(hi, v);
          for (let p = 0; p < 3; p++)
            sums[p] = (sums[p] as number) + (yuv[p * w * h + y * w + x] as number);
          count++;
        }
      }
      const i = cy * cols + cx;
      out.tone[i] =
        hi - lo > BOX_SPREAD ? NONE : hi <= BOX_TONE ? DARK : lo >= 255 - BOX_TONE ? LIGHT : NONE;
      for (let p = 0; p < 3; p++) (out.mean[p] as Float32Array)[i] = (sums[p] as number) / count;
    }
  }
  return out;
}

/** Whether cell `i` of `mid` is a mix of the `ends`: each mean within theirs, ± `BOX_SPREAD`. */
function mixed(mid: Cells, ends: readonly Cells[], i: number): boolean {
  return mid.mean.every((m, p) => {
    const at = ends.map((e) => e.mean[p]?.[i] as number);
    const v = m[i] as number;
    return v >= Math.min(...at) - BOX_SPREAD && v <= Math.max(...at) + BOX_SPREAD;
  });
}

/** A box: a run of side-by-side cells of one tone, in the file's px. */
interface Box {
  tone: "dark" | "light";
  x: [number, number];
  y: [number, number];
  /** Of the frame, 0-1. */
  share: number;
}

/**
 * The boxes of frame `mid`: runs of cells (side by side, not corner to corner) near-uniform dark
 * or light there and no mix of what the ends show, largest first.
 */
function boxes(g: RegionFrames, at: Map<number, Cells>, mid: number, ends: number[]): Box[] {
  const [cols, rows] = [Math.ceil(g.w / BOX_CELL), Math.ceil(g.h / BOX_CELL)];
  const m = at.get(mid) as Cells;
  const sides = ends.map((e) => at.get(e) as Cells);
  const flagged = m.tone.map((t, i) => (t !== NONE && !mixed(m, sides, i) ? t : NONE));
  const seen = new Uint8Array(flagged.length);
  const [sx, sy] = [g.source.w / g.w, g.source.h / g.h];
  const out: Box[] = [];
  for (let i = 0; i < flagged.length; i++) {
    const t = flagged[i] as number;
    if (t === NONE || seen[i]) continue;
    const stack = [i];
    seen[i] = 1;
    let [px, x0, x1, y0, y1] = [0, cols, 0, rows, 0];
    while (stack.length > 0) {
      const j = stack.pop() as number;
      const [cx, cy] = [j % cols, Math.floor(j / cols)];
      const [cw, ch] = [
        Math.min(BOX_CELL, g.w - cx * BOX_CELL),
        Math.min(BOX_CELL, g.h - cy * BOX_CELL),
      ];
      px += cw * ch;
      [x0, x1, y0, y1] = [Math.min(x0, cx), Math.max(x1, cx), Math.min(y0, cy), Math.max(y1, cy)];
      for (const [nx, ny] of [
        [cx - 1, cy],
        [cx + 1, cy],
        [cx, cy - 1],
        [cx, cy + 1],
      ] as const) {
        const k = ny * cols + nx;
        if (nx < 0 || ny < 0 || nx >= cols || ny >= rows || seen[k] || flagged[k] !== t) continue;
        seen[k] = 1;
        stack.push(k);
      }
    }
    out.push({
      tone: t === DARK ? "dark" : "light",
      x: [Math.round(x0 * BOX_CELL * sx), Math.round(Math.min(g.w, (x1 + 1) * BOX_CELL) * sx)],
      y: [Math.round(y0 * BOX_CELL * sy), Math.round(Math.min(g.h, (y1 + 1) * BOX_CELL) * sy)],
      share: px / (g.w * g.h),
    });
  }
  return out.sort((a, b) => b.share - a.share);
}

const pct = (share: number) => `${(share * 100).toFixed(1)} %`;
const seconds = (t: number) => `${t.toFixed(3)} s`;
const where = (b: Box) =>
  `a ${b.tone} box at x ${b.x[0]}-${b.x[1]}, y ${b.y[0]}-${b.y[1]} px (${pct(b.share)} of the frame)`;
const valid = (t: Transition) =>
  Number.isFinite(t.from) && Number.isFinite(t.to) && t.from >= 0 && t.from < t.to;

/**
 * Every frame strictly inside each transition, in every format: a frame fails when a region of
 * at least `BOX_SHARE` of the frame is a near-uniform dark or light box there that is no mix of
 * what the transition's ends show (`BOX_SPREAD`). Each transition is one finding: failing, it
 * names its failing frames and the largest box, with its frame; passing, the largest box under
 * the share. A transition that is not a span of film seconds (finite, 0 ≤ from < to) fails. Frames inside the film's intended
 * black are not judged (a fade through black is meant to be dark), nor is a transition with no
 * frame inside it or one that starts past the file's end; a file with no picture is not judged,
 * nor is a film with no transition.
 */
export async function checkFadeBoxes(
  input: {
    film: Pick<Film, "fps" | "intendedBlack">;
    files: FormatFiles;
    transitions: readonly Transition[];
  },
  exec: Exec = localExec,
): Promise<CheckReport> {
  const { fps, intendedBlack = [] } = input.film;
  const black = (frame: number) =>
    intendedBlack.some((s) => toFrame(s.from, fps) <= frame && frame < toFrame(s.to, fps));
  const limits = `cells of ${BOX_CELL} px at a ${REGION_SIDE} px short side spanning at most ${BOX_SPREAD} of 255, within ${BOX_TONE} of black or white; a box under ${pct(BOX_SHARE)} of the frame passes`;
  const findings: Finding[] = [];
  for (const [format, file] of entries(input.files)) {
    if (input.transitions.length === 0) {
      findings.push({ ok: null, subject: file, format, message: "no transition to judge" });
      continue;
    }
    const v = (await probe(file, exec)).video;
    if (!v) {
      findings.push({ ok: null, subject: file, format, message: "no picture" });
      continue;
    }
    const last = v.frames - 1;
    const spans = input.transitions.map((t) => {
      const subject = `transition from ${seconds(t.from)} to ${seconds(t.to)}`;
      if (!valid(t)) {
        const message = `${file}: not a transition: from and to must be finite seconds, 0 ≤ from < to`;
        return { a: 0, b: 0, subject, skip: { ok: false, message } };
      }
      const [a, b] = [toFrame(t.from, fps), Math.min(toFrame(t.to, fps), last)];
      const why =
        a > last
          ? `starts at frame ${a}, past the file's last (${last})`
          : b - a < 2
            ? `no frame between its ends (frames ${a} and ${b})`
            : undefined;
      return { a, b, subject, skip: why ? { ok: null, message: `${file}: ${why}` } : undefined };
    });
    const g = await regionFrames(
      file,
      spans.flatMap((s) =>
        s.skip ? [] : Array.from({ length: s.b - s.a + 1 }, (_, i) => s.a + i),
      ),
      exec,
    );
    const at = new Map([...g.frames].map(([f, yuv]) => [f, cells(yuv, g.w, g.h)]));
    for (const { a, b, subject, skip } of spans) {
      if (skip) {
        findings.push({ subject, format, ...skip });
        continue;
      }
      const failed: number[] = [];
      let largest: { frame: number; box: Box } | undefined;
      let unjudged = 0;
      const inside = Array.from({ length: b - a - 1 }, (_, i) => a + 1 + i);
      for (const f of inside) {
        if (black(f)) {
          unjudged++;
          continue;
        }
        const top = boxes(g, at, f, [a, b])[0];
        if (top && top.share >= BOX_SHARE) failed.push(f);
        if (top && (!largest || top.share > largest.box.share)) largest = { frame: f, box: top };
      }
      const largestAt = largest
        ? `the largest is ${where(largest.box)} at frame ${largest.frame} (${seconds(largest.frame / fps)})`
        : "";
      const skipped = unjudged ? `; ${unjudged} inside intended black not judged` : "";
      findings.push(
        failed.length
          ? {
              ok: false,
              subject,
              format,
              message: `${file}: frames ${span(failed)} hold a box that is no mix of the ends (frames ${a} and ${b}); ${largestAt} (${limits})${skipped}`,
            }
          : {
              ok: true,
              subject,
              format,
              message: `${file}: frames ${span(inside)}, no box (${limits})${largestAt ? `; ${largestAt}` : ""}${skipped}`,
            },
      );
    }
  }
  return report("fade-boxes", findings);
}
