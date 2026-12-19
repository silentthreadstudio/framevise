/**
 * The onsets check (A7): an effect's loudest moment lands 1 to 3 frames after its picture cue,
 * where motion was measured to read with its sound (34-58 ms at 30 fps). The peak is found in the
 * effect's own file, over the span the mix plays, and placed where the mix starts it.
 */
import { type Exec, localExec } from "../media/exec.ts";
import { peakOffset } from "../media/measure.ts";
import { type CheckReport, type Finding, report } from "./report.ts";

/** The window an effect's peak must land in, frames after its cue (A7). */
export const ONSET_FRAMES = { min: 1, max: 3 } as const;

export interface OnsetEffect {
  /** How the effect is named in the report: its beat and id. */
  subject: string;
  /** The picture cue, film seconds. */
  cue: number;
  /** Where the mix starts the effect's sound, film seconds. */
  at: number;
  file: string;
  /** Seconds into the file; 0 by default. */
  in?: number;
  /** Seconds played; to the file's end when absent or null. */
  dur?: number | null;
}

/** Each effect's peak against its cue, in frames at `fps`. */
export async function checkOnsets(
  input: { effects: readonly OnsetEffect[]; fps: number },
  exec: Exec = localExec,
): Promise<CheckReport> {
  const { min, max } = ONSET_FRAMES;
  const findings: Finding[] = [];
  for (const e of input.effects) {
    const peak = e.at + (await peakOffset(e.file, { start: e.in ?? 0, dur: e.dur ?? null }, exec));
    const frames = (peak - e.cue) * input.fps;
    // A thousandth of a frame of slack, so float noise at the window's edges does not decide.
    const ok = frames >= min - 1e-3 && frames <= max + 1e-3;
    findings.push({
      ok,
      subject: e.subject,
      message: `peaks ${Math.round((peak - e.cue) * 1000)} ms (${frames.toFixed(2)} frames) after its cue (${min}-${max} frames)`,
    });
  }
  return report("onsets", findings);
}
