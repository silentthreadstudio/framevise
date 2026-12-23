/**
 * Voice cuts land in silence (lab round 7 § 3): a beat boundary inside "one point one / No"
 * clipped a word. The check reads the film's voice part around every beat boundary; `quietest`
 * (media/measure) gives the point an assembler snaps a cut to.
 */
import type { BeatFilm } from "@framevise/spec";
import { type Exec, localExec } from "../media/exec.ts";
import { CUT_WINDOW, LEVEL_BLOCK, levelAround, type Probe, probe } from "../media/measure.ts";
import { beatStarts } from "../media/mix.ts";
import { type CheckKind, type CheckReport, type Finding, report } from "./report.ts";

/**
 * The loudest a cut's window may be, dBFS of a `LEVEL_BLOCK` RMS on the loudest channel: between
 * a voice's room tone (about -50 to -75 in the hash map's take, between its words) and its
 * quietest word. A cut at the middle of any of the hash map's 179 placed words of 0.1 s or more
 * reads -31.4 or louder; its approved boundaries fall between voice slices, in digital silence.
 * A known limit: a soft word tail (a final "s" or "k") under -40 dBFS passes, so a cut a frame
 * before the end of such a word is not seen.
 */
export const SILENCE_DBFS = -40;

export const dbfs = (d: number) => (Number.isFinite(d) ? d.toFixed(1) : "-inf");

/** Why a probed file is not a voice stem these checks can read, or undefined. */
export function refusal(p: Probe): string | undefined {
  if (p.video) return "has a picture: a render, not the voice stem, which is all the check reads";
  return p.audio ? undefined : "has no sound";
}

/**
 * Why second `at` of the stem cannot be read, or undefined: it is past the stem's end, or the
 * header states no duration (a file written through a pipe), so the end is not known.
 */
export function unread(duration: number, at: number): string | undefined {
  if (!(duration > 0)) return "states no duration";
  return at > duration ? `past the end of the voice stem (${duration.toFixed(3)} s)` : undefined;
}

/**
 * Every beat boundary of the film on its voice stem: the loudest 10 ms within ± `CUT_WINDOW` of
 * the cut, at most `SILENCE_DBFS`. Each boundary is a finding naming the beat the cut opens and
 * its film time. It reads the voice stem only: a mix puts music and effects at the cuts, which
 * fails them all, so a file with a picture (a render, not a stem) is not judged. Neither is a
 * boundary past the stem's end, or any in a stem whose header states no duration. The report is
 * ok only when every cut was judged and passed: unlike other checks, a finding not judged is not
 * ok, so a wrong or short file is never read as a pass. A caller tells it from a failure by its
 * findings. A film of one beat has no cut, so nothing is left unjudged: it passes, with a finding
 * that says so.
 */
export async function checkVoiceCuts(
  input: { film: BeatFilm; stem: string },
  exec: Exec = localExec,
): Promise<CheckReport> {
  const { stem } = input;
  const p = await probe(stem, exec);
  const refused = refusal(p);
  if (refused) return judged("voice-cuts", [{ ok: null, subject: stem, message: refused }]);
  const { channels } = p.audio as NonNullable<typeof p.audio>;
  const starts = beatStarts(input.film);
  const limits = `${LEVEL_BLOCK * 1000} ms RMS within ± ${CUT_WINDOW * 1000} ms; at most ${SILENCE_DBFS} dBFS`;
  const findings: Finding[] = [];
  for (const [i, b] of input.film.beats.entries()) {
    if (i === 0) continue;
    const at = starts.get(b.id) ?? 0;
    const subject = `cut into ${b.id} at ${at.toFixed(3)} s`;
    const why = unread(p.duration, at);
    if (why) {
      findings.push({ ok: null, subject, message: `${stem}: ${why}` });
      continue;
    }
    const level = await levelAround(stem, { at, channels }, exec);
    findings.push({
      ok: level.dbfs <= SILENCE_DBFS,
      subject,
      message: `${stem}: loudest ${dbfs(level.dbfs)} dBFS (${limits})`,
    });
  }
  if (findings.length === 0) {
    findings.push({ ok: true, subject: stem, message: "one beat: no cut to judge" });
  }
  return judged("voice-cuts", findings);
}

/** A voice check's report, ok only when every finding was judged and passed. */
export function judged(kind: CheckKind, findings: Finding[]): CheckReport {
  return { ...report(kind, findings), ok: findings.every((f) => f.ok === true) };
}
