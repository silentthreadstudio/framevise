/**
 * The onsets check (A7): an effect's sound lands from 1 frame before its picture cue to 3 after
 * (the owner's call, the research's tolerance), aiming for 1 to 2 after, where motion was measured
 * to read with its sound (34-58 ms at 30 fps). Outside -1 to +3 it fails; outside 1-2 it passes
 * with a note. The sound is read in the effect's own file, over the
 * span the mix plays, and placed where the mix starts it. Which point of the sound is timed:
 *
 * - a sound that hits hard (a tick, a knock, a run of key ticks) by its first hit;
 * - a sound that swells (a slide, a pen stroke) by its onset;
 * - or the point the effect declares (`anchor`): a reversed clink is built to peak on the lift.
 *
 * An effect with no picture cue on file (a reversed sound timed only by its own designed peak has
 * none either) is not judged: reported as such, never as late, early or passing.
 */
import { type Exec, localExec } from "../media/exec.ts";
import { soundPoints } from "../media/measure.ts";
import { type CheckReport, type Finding, report } from "./report.ts";

/** The window an effect's sound must land in, frames after its cue (A7, the owner's call). */
export const ONSET_FRAMES = { min: -1, max: 3 } as const;
/** The target inside it; outside, the effect passes with a note. */
export const ONSET_TARGET = { min: 1, max: 2 } as const;

/** The point of a sound the check times. */
export type OnsetAnchor = "transient" | "onset" | "peak";

export interface OnsetEffect {
  /** How the effect is named in the report: its beat and id. */
  subject: string;
  /** The picture cue, film seconds; null when no picture cue is on file. */
  cue: number | null;
  /** Where the cue comes from, or why there is none, for the report. */
  cueFrom?: string;
  /** Where the mix starts the effect's sound, film seconds. */
  at: number;
  file: string;
  /** Seconds into the file; 0 by default. */
  in?: number;
  /** Seconds played; to the file's end when absent or null. */
  dur?: number | null;
  /** The point to time; by default the first hit of a hard sound, else the onset. */
  anchor?: OnsetAnchor;
}

const NAMES: Record<OnsetAnchor, string> = {
  transient: "first hit",
  onset: "onset",
  peak: "peak",
};

/** Each effect's sound against its cue, in frames at `fps`. */
export async function checkOnsets(
  input: { effects: readonly OnsetEffect[]; fps: number },
  exec: Exec = localExec,
): Promise<CheckReport> {
  const findings: Finding[] = [];
  // No tolerance: the epsilon only absorbs float rounding of a time exactly on an edge.
  const inside = (v: number, w: { min: number; max: number }) =>
    v >= w.min - 1e-9 && v <= w.max + 1e-9;
  for (const e of input.effects) {
    const points = await soundPoints(e.file, { start: e.in ?? 0, dur: e.dur ?? null }, exec);
    const anchor = e.anchor ?? (points.hard ? "transient" : "onset");
    const lands = e.at + points[anchor];
    const from = e.cueFrom ? ` (${e.cueFrom})` : "";
    if (e.cue === null) {
      findings.push({
        ok: null,
        subject: e.subject,
        message: `not judged: no picture cue${from}; its ${NAMES[anchor]} plays at ${lands.toFixed(3)} s`,
      });
      continue;
    }
    const frames = (lands - e.cue) * input.fps;
    const finding: Finding = {
      ok: inside(frames, ONSET_FRAMES),
      subject: e.subject,
      message: `${NAMES[anchor]} ${Math.round((lands - e.cue) * 1000)} ms (${frames.toFixed(2)} frames) after its cue${from}; the window is ${ONSET_FRAMES.min} to +${ONSET_FRAMES.max} frames`,
    };
    if (finding.ok === true && !inside(frames, ONSET_TARGET)) {
      finding.note = `outside the ${ONSET_TARGET.min}-${ONSET_TARGET.max} frame target`;
    }
    findings.push(finding);
  }
  return report("onsets", findings);
}
