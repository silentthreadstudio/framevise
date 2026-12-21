/**
 * Opaque boxes during fades (lab round 7 § 5): panels turned into black rectangles mid-fade, and
 * the blank check missed them because the frame was not all black. This check samples every frame
 * inside each transition and fails one where a large region is a flat dark (or light) box while
 * both ends of the transition show something else there.
 */
import type { Film } from "@framevise/spec";
import { toFrame } from "../cues/index.ts";
import { type Exec, localExec } from "../media/exec.ts";
import { type GrayFrames, grayFrames, probe, REGION_SIDE } from "../media/measure.ts";
import type { FormatFiles } from "./renders.ts";
import { type CheckReport, entries, type Finding, report } from "./report.ts";

/** A transition in film seconds: the picture goes from its state at `from` to its state at `to`. */
export interface Transition {
  from: number;
  to: number;
}

/** A region is read in square cells of this many px of the `REGION_SIDE` (60 px at 1080p). */
export const BOX_CELL = 8;
/** A cell is near-uniform when its darkest and lightest px differ by at most this, of 255. */
export const BOX_SPREAD = 8;
/**
 * A near-uniform cell is dark when its lightest px is at most this, light when its darkest is at
 * least 255 minus it: a black box, the hash map's paper (233) and white alike.
 */
export const BOX_TONE = 48;
/**
 * The share of the frame a box must cover, as one run of side-by-side cells, to fail. Calibrated
 * on the hash map's 1080p masters, judging every 0.5 s and 1 s of the film, starting every 0.1 s
 * and cuts included, as a transition: the largest region turning flat while both ends show
 * content there covers 2.5 % (1:1; 1.4 % in 16:9, 0.7 % in 9:16), the paper showing where a
 * drawing moved away and another arrived. A panel of 430 x 240 px at 1080p covers 5 %.
 */
export const BOX_SHARE = 0.04;

const NONE = 0;
const DARK = 1;
const LIGHT = 2;

/** Each cell's tone, row by row: `DARK` or `LIGHT` when near-uniform at that end, else `NONE`. */
function tones(luma: Uint8Array, w: number, h: number): Uint8Array {
  const [cols, rows] = [Math.ceil(w / BOX_CELL), Math.ceil(h / BOX_CELL)];
  const out = new Uint8Array(cols * rows);
  for (let cy = 0; cy < rows; cy++) {
    for (let cx = 0; cx < cols; cx++) {
      let [lo, hi] = [255, 0];
      for (let y = cy * BOX_CELL; y < Math.min(h, (cy + 1) * BOX_CELL); y++) {
        for (let x = cx * BOX_CELL; x < Math.min(w, (cx + 1) * BOX_CELL); x++) {
          const v = luma[y * w + x] as number;
          lo = Math.min(lo, v);
          hi = Math.max(hi, v);
        }
      }
      out[cy * cols + cx] =
        hi - lo > BOX_SPREAD ? NONE : hi <= BOX_TONE ? DARK : lo >= 255 - BOX_TONE ? LIGHT : NONE;
    }
  }
  return out;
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
 * The boxes of frame `mid`: runs of cells (side by side, not corner to corner) near-uniform in one
 * tone there and not in that tone at either end, largest first.
 */
function boxes(g: GrayFrames, tone: Map<number, Uint8Array>, mid: number, ends: number[]): Box[] {
  const [cols, rows] = [Math.ceil(g.w / BOX_CELL), Math.ceil(g.h / BOX_CELL)];
  const at = tone.get(mid) as Uint8Array;
  const flagged = at.map((t, i) =>
    t !== NONE && ends.every((e) => tone.get(e)?.[i] !== t) ? t : NONE,
  );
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

/**
 * Every frame strictly inside each transition, in every format: it fails when a region of at least
 * `BOX_SHARE` of the frame is a near-uniform dark or light box there while neither end of the
 * transition (its frames at `from` and `to`) has that box. Each failing frame is a finding naming
 * its number, time and box; a transition with none passes, naming its largest box under the
 * share. Frames inside the film's intended black are not judged (a fade through black is meant
 * to be dark), nor is a transition with no frame inside it, or one whose end the file does not
 * reach; a file with no picture is not judged, nor is a film with no transition.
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
    const spans = input.transitions.map((t) => {
      const [a, b] = [toFrame(t.from, fps), toFrame(t.to, fps)];
      const subject = `transition from ${seconds(t.from)} to ${seconds(t.to)}`;
      const skip =
        b >= v.frames
          ? `${file}: ends at frame ${b}, past the file's last (${v.frames - 1})`
          : b - a < 2
            ? `${file}: no frame between its ends (frames ${a} and ${b})`
            : undefined;
      return { a, b, subject, skip };
    });
    const judged = spans.filter((s) => !s.skip);
    const g = await grayFrames(
      file,
      judged.flatMap((s) => Array.from({ length: s.b - s.a + 1 }, (_, i) => s.a + i)),
      exec,
    );
    const tone = new Map([...g.frames].map(([f, luma]) => [f, tones(luma, g.w, g.h)]));
    for (const { a, b, subject, skip } of spans) {
      if (skip) {
        findings.push({ ok: null, subject, format, message: skip });
        continue;
      }
      let failed = false;
      let largest: { frame: number; box: Box } | undefined;
      let unjudged = 0;
      for (let f = a + 1; f < b; f++) {
        if (black(f)) {
          unjudged++;
          continue;
        }
        const found = boxes(g, tone, f, [a, b]);
        const over = found.filter((x) => x.share >= BOX_SHARE);
        for (const box of over) {
          failed = true;
          findings.push({
            ok: false,
            subject: `frame ${f} at ${seconds(f / fps)}`,
            format,
            message: `${file}: ${where(box)}, which neither end of the ${subject} (frames ${a} and ${b}) has; ${limits}`,
          });
        }
        const top = found[0];
        if (top && (!largest || top.share > largest.box.share)) largest = { frame: f, box: top };
      }
      if (failed) continue;
      findings.push({
        ok: true,
        subject,
        format,
        message:
          `${file}: frames ${a + 1}-${b - 1}, no box (${limits})` +
          (largest ? `; the largest is ${where(largest.box)} at frame ${largest.frame}` : "") +
          (unjudged ? `; ${unjudged} inside intended black not judged` : ""),
      });
    }
  }
  return report("fade-boxes", findings);
}
