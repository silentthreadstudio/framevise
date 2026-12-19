/**
 * The determinism check (A7): a composition renders the same frames every time. Two seconds are
 * rendered twice, then once more starting cold in the middle of that span; every frame's hash must
 * match across the three. A second run that differs catches `Math.random` and clock reads; a cold
 * start that differs catches state carried from frame to frame, such as damping.
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { frameFile, HYPERFRAMES_KIND, type HyperframesOutput } from "../jobs/hyperframes.ts";
import type { Scheduler } from "../jobs/scheduler.ts";
import { type CheckReport, type Finding, report } from "./report.ts";

/** How long the rendered span is, seconds (A7). */
export const DETERMINISM_SECONDS = 2;

/**
 * Renders frames `[from, to)` of one composition into a new folder at `folder`, and returns the
 * folder the frames are in, named by frame number as the HyperFrames runner names them.
 */
export type RenderFrames = (from: number, to: number, folder: string) => Promise<string>;

export interface DeterminismSubject {
  /** How the composition is named in the report: its beat and format. */
  subject: string;
  render: RenderFrames;
  from: number;
  to: number;
}

/** Renders each subject three times into `dir` (cleared afterwards) and compares the frames. */
export async function checkDeterminism(input: {
  subjects: readonly DeterminismSubject[];
  dir: string;
}): Promise<CheckReport> {
  const findings: Finding[] = [];
  for (const [k, s] of input.subjects.entries()) {
    const mid = s.from + Math.floor((s.to - s.from) / 2);
    const folders = [
      join(input.dir, `${k}-a`),
      join(input.dir, `${k}-b`),
      join(input.dir, `${k}-cold`),
    ];
    try {
      const a = await s.render(s.from, s.to, folders[0] as string);
      const b = await s.render(s.from, s.to, folders[1] as string);
      const cold = await s.render(mid, s.to, folders[2] as string);
      const rerun: number[] = [];
      const coldStart: number[] = [];
      for (let f = s.from; f < s.to; f++) {
        const hash = frameHash(a, f);
        if (hash === undefined || hash !== frameHash(b, f)) rerun.push(f);
        if (f >= mid && (hash === undefined || hash !== frameHash(cold, f))) coldStart.push(f);
      }
      const problems = [
        rerun.length ? `a second render differs at frames ${span(rerun)}` : "",
        coldStart.length ? `a cold start at frame ${mid} differs at frames ${span(coldStart)}` : "",
      ].filter(Boolean);
      findings.push({
        ok: problems.length === 0,
        subject: s.subject,
        message: problems.length
          ? problems.join("; ")
          : `frames ${s.from}-${s.to - 1} match across two renders and a cold start at ${mid}`,
      });
    } finally {
      for (const folder of folders) {
        rmSync(folder, { recursive: true, force: true });
        rmSync(`${folder}.noindex`, { recursive: true, force: true });
      }
    }
  }
  return report("determinism", findings);
}

/** A `RenderFrames` that renders through the scheduler with the HyperFrames runner. */
export function hyperframesFrames(
  scheduler: Scheduler,
  job: { film: string; project: string; composition?: string; version: string; fps: number },
): RenderFrames {
  return async (from, to, folder) => {
    const { film, ...rest } = job;
    const { job: done, output } = await scheduler.submit({
      film,
      kind: HYPERFRAMES_KIND,
      input: { ...rest, from, to, frames: folder },
    }).done;
    if (done.status !== "done") {
      throw new Error(
        `render of frames ${from}-${to} ${done.status}: ${done.reason ?? "no reason"}`,
      );
    }
    return (output as HyperframesOutput).folder;
  };
}

function frameHash(folder: string, frame: number): string | undefined {
  const path = join(folder, frameFile(frame));
  return existsSync(path)
    ? createHash("sha256").update(readFileSync(path)).digest("hex")
    : undefined;
}

/** Frame numbers as runs: `3-5, 9`. */
function span(frames: readonly number[]): string {
  const runs: string[] = [];
  let start = frames[0];
  for (let i = 1; i <= frames.length; i++) {
    const prev = frames[i - 1] as number;
    if (frames[i] !== prev + 1) {
      runs.push(start === prev ? String(prev) : `${start}-${prev}`);
      start = frames[i];
    }
  }
  return runs.join(", ");
}
