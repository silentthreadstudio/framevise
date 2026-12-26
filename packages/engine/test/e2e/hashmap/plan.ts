/**
 * The proof 3 run's plan, as plain data: which render jobs it submits, with what pin and intended
 * black, and the published joins it holds the cuts to. No file here renders or writes anything.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { BeatFilm, BlackSpan, FormatId, HyperframesRunners } from "@framevise/spec";
import type { PublishedJoin } from "../../../src/checks/index.ts";
import { toFrame } from "../../../src/cues/index.ts";
import { type HyperframesInput, MAX_CHUNK_FRAMES } from "../../../src/jobs/index.ts";

/** The formats the lab made. */
export type LabFormat = Extract<FormatId, "16x9" | "9x16" | "1x1">;

export const FORMATS: LabFormat[] = ["16x9", "9x16", "1x1"];

/** Each format's HyperFrames root in a hash map beat folder. */
export const ROOTS: Record<LabFormat, string> = {
  "16x9": "index.html",
  "9x16": "vertical.html",
  "1x1": "square.html",
};

/** A beat's first film frame and its length in frames. */
export function beatFrames(film: BeatFilm, beat: string): { start: number; frames: number } {
  let start = 0;
  for (const ref of film.beats) {
    const frames = toFrame(ref.dur, film.fps);
    if (ref.id === beat) return { start, frames };
    start += frames;
  }
  throw new Error(`the film has no beat ${beat}`);
}

/**
 * The film's intended black (film seconds) as the runner reads it for one beat rendered as its own
 * composition: film frames, shifted so the beat's first frame is 0, clipped to the beat. A span
 * outside the beat is left out.
 */
export function beatBlack(
  film: BeatFilm,
  beat: string,
  black: readonly BlackSpan[] = film.intendedBlack ?? [],
): { from: number; to: number }[] {
  const { start, frames } = beatFrames(film, beat);
  return black
    .map((s) => ({
      from: Math.max(0, toFrame(s.from, film.fps) - start),
      to: Math.min(frames, toFrame(s.to, film.fps) - start),
    }))
    .filter((s) => s.to > s.from);
}

/** One render job: a chunk of one beat in one format. */
export interface RenderJob {
  beat: string;
  format: FormatId;
  input: HyperframesInput;
}

/**
 * Every render job for the film's beats in every format, a chunk (at most 120 frames) per job so
 * the GPU lock is given back between them. `projects` names each beat's HyperFrames project and
 * `frames` its frame folder per format; `runners` is the pin they render at.
 */
export function renderJobs(
  film: BeatFilm,
  runners: HyperframesRunners,
  projects: (beat: string) => string,
  frames: (beat: string, format: FormatId) => string,
): RenderJob[] {
  const jobs: RenderJob[] = [];
  for (const format of FORMATS) {
    for (const ref of film.beats) {
      const { frames: n } = beatFrames(film, ref.id);
      for (let from = 0; from < n; from += MAX_CHUNK_FRAMES) {
        jobs.push({
          beat: ref.id,
          format,
          input: {
            project: projects(ref.id),
            composition: ROOTS[format],
            runners,
            fps: film.fps,
            from,
            to: Math.min(from + MAX_CHUNK_FRAMES, n),
            frames: frames(ref.id, format),
            intendedBlack: beatBlack(film, ref.id),
          },
        });
      }
    }
  }
  return jobs;
}

/** The published joins per format, from the edit list's "Joins" table. */
export function publishedJoins(edl: string): Record<LabFormat, PublishedJoin[]> {
  const out: Record<LabFormat, PublishedJoin[]> = {
    "16x9": [],
    "9x16": [],
    "1x1": [],
  };
  const at = edl.indexOf("### Joins");
  if (at < 0) throw new Error('the edit list has no "Joins" section');
  const rest = edl.slice(at + 4);
  const end = rest.search(/\n#{2,3} /);
  for (const line of (end < 0 ? rest : rest.slice(0, end)).split("\n")) {
    const m =
      /^\| .+? \| (\d+) \| \*\*([\d.]+) %\*\*.*?\| \*\*([\d.]+) %\*\*.*?\| \*\*([\d.]+) %\*\*/.exec(
        line,
      );
    if (!m) continue;
    FORMATS.forEach((f, i) => {
      out[f].push({ frame: Number(m[1]), pct: Number(m[i + 2]) });
    });
  }
  return out;
}

/**
 * The HyperFrames version the lab's beats pin (`hyperframes@x.y.z` in each beat's package.json):
 * the one its approved masters were rendered at. Refuses beats that disagree or pin none.
 */
export function labPin(lab: string, beats: readonly string[]): HyperframesRunners {
  const pins = new Set<string>();
  for (const beat of beats) {
    const text = readFileSync(join(lab, "beats", beat, "package.json"), "utf8");
    const found = [...text.matchAll(/hyperframes@(\d+\.\d+\.\d+)/g)].map((m) => m[1] as string);
    if (found.length === 0) throw new Error(`beats/${beat}/package.json pins no hyperframes`);
    for (const v of found) pins.add(v);
  }
  if (pins.size !== 1) throw new Error(`the lab's beats pin hyperframes ${[...pins].join(", ")}`);
  return { hyperframes: [...pins][0] as string };
}

/** How far either side of its own place the beat-placement check looks for a beat, in frames. */
export const PLACEMENT_OFFSETS = [-2, -1, 0, 1, 2] as const;

/**
 * The least SSIM a beat span scores at offset 0 and still counts as the lab's picture. Beats in
 * place score 0.966 to 0.988 (GPU against software raster, 720p-scaled renders included); a wrong
 * beat or a wrong format root scored at most 0.86 (verify r7). A peak at 0 alone proves only timing:
 * a wrong picture scores flat across offsets.
 */
export const PLACEMENT_FLOOR = 0.93;

/** The offset a scan matches best; a tie keeps 0, then the offset nearest it. */
export function bestOffset(scan: readonly { offset: number; ssim: number }[]): number {
  let best: { offset: number; ssim: number } | undefined;
  for (const s of scan) {
    if (Number.isNaN(s.ssim)) continue;
    const better =
      !best ||
      s.ssim > best.ssim ||
      (s.ssim === best.ssim && Math.abs(s.offset) < Math.abs(best.offset));
    if (better) best = s;
  }
  return best ? best.offset : 0;
}

/**
 * Whether a beat sits at its own frames: offset 0 scores at least the floor, and no other offset
 * matches its reference better. A tie keeps 0, so a beat that holds still passes; a scan with no
 * score at 0 fails.
 */
export function placedAtZero(scan: readonly { offset: number; ssim: number }[]): boolean {
  const at = scan.find((s) => s.offset === 0)?.ssim;
  if (at === undefined || Number.isNaN(at) || at < PLACEMENT_FLOOR) return false;
  return scan.every((s) => s.offset === 0 || !(s.ssim > at));
}

/** The beats none of whose spans was judged: a check with nothing judged for a beat proves nothing. */
export function unjudgedBeats(spans: readonly { beat: string; judged: boolean }[]): string[] {
  const judged = new Map<string, boolean>();
  for (const s of spans) judged.set(s.beat, (judged.get(s.beat) ?? false) || s.judged);
  return [...judged].filter(([, j]) => !j).map(([beat]) => beat);
}
