/**
 * Voice cuts land in silence (lab round 7 § 3): a beat boundary inside "one point one / No"
 * clipped a word. The check reads the film's voice stem, or its mix where nothing else sounds at
 * a cut, around every beat boundary; `quietest` (media/measure) gives the point an assembler
 * snaps a cut to.
 */
import type { BeatFilm } from "@framevise/spec";
import { type Exec, localExec } from "../media/exec.ts";
import { CUT_WINDOW, LEVEL_BLOCK, levelAround } from "../media/measure.ts";
import { beatStarts } from "../media/mix.ts";
import { type CheckReport, type Finding, report } from "./report.ts";

/**
 * The loudest a cut's window may be, dBFS of a `LEVEL_BLOCK` RMS: between a voice's room tone
 * (about -50 to -75 in the hash map's take, between its words) and its quietest word. A cut at
 * the middle of any of the hash map's 179 placed words of 0.1 s or more reads -31.4 or louder;
 * its approved boundaries fall between voice slices, in digital silence.
 */
export const SILENCE_DBFS = -40;

const dbfs = (d: number) => (Number.isFinite(d) ? d.toFixed(1) : "-inf");

/**
 * Every beat boundary of the film on `file` (its voice stem, or its mix): the loudest 10 ms
 * within ± `CUT_WINDOW` of the cut, at most `SILENCE_DBFS`. Each boundary is a finding naming the
 * beat the cut opens and its film time; a film of one beat has no cut to judge.
 */
export async function checkVoiceCuts(
  input: { film: BeatFilm; file: string },
  exec: Exec = localExec,
): Promise<CheckReport> {
  const starts = beatStarts(input.film);
  const limits = `${LEVEL_BLOCK * 1000} ms RMS within ± ${CUT_WINDOW * 1000} ms; at most ${SILENCE_DBFS} dBFS`;
  const findings: Finding[] = [];
  for (const [i, b] of input.film.beats.entries()) {
    if (i === 0) continue;
    const at = starts.get(b.id) ?? 0;
    const level = await levelAround(input.file, { at }, exec);
    findings.push({
      ok: level.dbfs <= SILENCE_DBFS,
      subject: `cut into ${b.id} at ${at.toFixed(3)} s`,
      message: `${input.file}: loudest ${dbfs(level.dbfs)} dBFS (${limits})`,
    });
  }
  if (findings.length === 0) {
    findings.push({ ok: null, subject: input.file, message: "one beat: no cut to judge" });
  }
  return report("voice-cuts", findings);
}
