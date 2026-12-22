/**
 * The determinism check (A7): a composition renders the same frames every time. Two seconds are
 * rendered twice, then once more starting cold in the middle of that span, and every frame is
 * compared across the three. A second render that differs catches clock reads (HyperFrames
 * 0.10.52 seeds `Math.random` and `crypto.getRandomValues`, so those render alike; a wall-clock
 * source such as `performance.timeOrigin` does not); a cold start that differs catches state
 * carried from frame to frame, such as damping.
 *
 * The runner renders in software raster, where the hash map's renders and cold starts come out
 * byte-identical (DEBT-10). On the GPU raster the masters were made with, a warm and a cold render
 * drew text edges a hair apart (at most 6 of 255), and a second launch could draw an SVG filter
 * another way. The check still passes frames that differ within a tolerance and says they are not
 * byte-identical, with the size of each difference.
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { filmPath, filmRelative } from "../film/confine.ts";
import {
  frameFile,
  HYPERFRAMES_KIND,
  type HyperframesInput,
  type HyperframesOutput,
} from "../jobs/hyperframes.ts";
import type { Scheduler } from "../jobs/scheduler.ts";
import { type Exec, localExec } from "../media/exec.ts";
import { type ImageDiff, imageDiff } from "../media/measure.ts";
import { type CheckReport, type Finding, report, span } from "./report.ts";

/** How long the rendered span is, seconds (A7). */
export const DETERMINISM_SECONDS = 2;

/** Frames that differ pass when every channel is within `maxDelta` and SSIM is at least `ssim`. */
export const DETERMINISM_TOLERANCE = { maxDelta: 8, ssim: 0.9999 } as const;

/**
 * Renders frames `[from, to)` of one composition into a new folder at `folder`, and returns the
 * folder the frames are in, named by frame number as the HyperFrames runner names them. `film` is
 * the film folder `folder` lies in.
 */
export type RenderFrames = (
  from: number,
  to: number,
  folder: string,
  film?: string,
) => Promise<string>;

export interface DeterminismSubject {
  /** How the composition is named in the report: its beat and format. */
  subject: string;
  render: RenderFrames;
  from: number;
  to: number;
}

/** One frame that is not byte-identical: its difference, or missing from a render. */
type Difference = { frame: number } & (ImageDiff | { missing: true });

/**
 * Renders each subject three times into `dir` (cleared afterwards), a folder in the film folder
 * `film`, and compares the frames. No link below `film` is written or deleted through.
 */
export async function checkDeterminism(
  input: { subjects: readonly DeterminismSubject[]; dir: string; film: string },
  exec: Exec = localExec,
): Promise<CheckReport> {
  const findings: Finding[] = [];
  const own = (name: string) =>
    filmPath(input.film, join(filmRelative(input.film, input.dir), name));
  for (const [k, s] of input.subjects.entries()) {
    const mid = s.from + Math.floor((s.to - s.from) / 2);
    const names = [`${k}-a`, `${k}-b`, `${k}-cold`];
    const cleared = names.flatMap((name) => [name, `${name}.noindex`]);
    /** Renders into the folder `name`, asked about right before: a renderer may make either. */
    const render = (from: number, name: string) => {
      own(`${name}.noindex`);
      own(name);
      return s.render(from, s.to, join(input.dir, name), input.film);
    };
    // Before anything is rendered into any of them.
    cleared.forEach(own);
    try {
      const a = await render(s.from, `${k}-a`);
      const b = await render(s.from, `${k}-b`);
      const cold = await render(mid, `${k}-cold`);
      const rerun: Difference[] = [];
      const coldStart: Difference[] = [];
      for (let f = s.from; f < s.to; f++) {
        const second = await compare(a, b, f, exec);
        if (second) rerun.push(second);
        const fresh = f >= mid ? await compare(a, cold, f, exec) : undefined;
        if (fresh) coldStart.push(fresh);
      }
      const beyond = [...rerun, ...coldStart].filter((d) => !within(d)).map((d) => d.frame);
      const parts = [
        rerun.length ? `a second render differs at frames ${described(rerun)}` : "",
        coldStart.length
          ? `a cold start at frame ${mid} differs at frames ${described(coldStart)}`
          : "",
      ].filter(Boolean);
      const { maxDelta, ssim } = DETERMINISM_TOLERANCE;
      findings.push({
        ok: beyond.length === 0,
        subject: s.subject,
        message:
          parts.length === 0
            ? `frames ${s.from}-${s.to - 1} byte-identical across two renders and a cold start at ${mid}`
            : beyond.length === 0
              ? `not byte-identical, within the tolerance (delta <= ${maxDelta}, SSIM >= ${ssim}): ${parts.join("; ")}`
              : `${parts.join("; ")}; beyond the tolerance (delta <= ${maxDelta}, SSIM >= ${ssim}) at frames ${span([...new Set(beyond)].sort((p, q) => p - q))}`,
      });
    } finally {
      for (const folder of cleared) rmSync(own(folder), { recursive: true, force: true });
    }
  }
  return report("determinism", findings);
}

/** How frame `frame` differs between two renders; undefined when byte-identical. */
async function compare(
  p: string,
  q: string,
  frame: number,
  exec: Exec,
): Promise<Difference | undefined> {
  const [x, y] = [join(p, frameFile(frame)), join(q, frameFile(frame))];
  if (!existsSync(x) || !existsSync(y)) return { frame, missing: true };
  if (sha256(x) === sha256(y)) return undefined;
  return { frame, ...(await imageDiff(x, y, exec)) };
}

const within = (d: Difference) =>
  !("missing" in d) &&
  d.maxDelta <= DETERMINISM_TOLERANCE.maxDelta &&
  d.ssim >= DETERMINISM_TOLERANCE.ssim;

/** Differing frames as runs, with the largest difference among them. */
function described(diffs: readonly Difference[]): string {
  const frames = span(diffs.map((d) => d.frame));
  const missing = diffs.filter((d) => "missing" in d).map((d) => d.frame);
  const sized = diffs.filter((d): d is { frame: number } & ImageDiff => !("missing" in d));
  const size = sized.length
    ? ` (max delta ${Math.max(...sized.map((d) => d.maxDelta))}/255, up to ${Math.max(...sized.map((d) => d.pixels))} pixels, SSIM >= ${Math.min(...sized.map((d) => d.ssim)).toFixed(6)})`
    : "";
  return `${frames}${size}${missing.length ? `, missing at frames ${span(missing)}` : ""}`;
}

/**
 * A `RenderFrames` that renders through the scheduler with the HyperFrames runner, at the version
 * the film pins (`runners`).
 */
export function hyperframesFrames(
  scheduler: Scheduler,
  job: { film: string } & Pick<HyperframesInput, "project" | "composition" | "runners" | "fps">,
): RenderFrames {
  return async (from, to, folder, into) => {
    const { film, ...rest } = job;
    const { job: done, output } = await scheduler.submit({
      film,
      kind: HYPERFRAMES_KIND,
      input: { ...rest, from, to, frames: folder, ...(into ? { film: into } : {}) },
    }).done;
    if (done.status !== "done") {
      throw new Error(
        `render of frames ${from}-${to} ${done.status}: ${done.reason ?? "no reason"}`,
      );
    }
    return (output as HyperframesOutput).folder;
  };
}

function sha256(path: string): string {
  return createHash("sha256").update(readFileSync(path)).digest("hex");
}
