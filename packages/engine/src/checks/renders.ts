/**
 * The checks run on rendered files: length (AC5: every format holds the film's frames at its
 * size), loudness (−16.0 ± 0.5 LUFS, a true-peak ceiling), joins (each cut within ± 0.5 points of
 * the published table), picture (SSIM ≥ 0.99 per sampled frame against the approved render),
 * freeze (A7: no still over 1 s) and blank (no pure-white frame, and no pure-black one outside the
 * film's intended black).
 */
import type { BeatFilm, Film, FormatId } from "@framevise/spec";
import { toFrame } from "../cues/index.ts";
import { type Exec, localExec } from "../media/exec.ts";
import { BLANK_TOLERANCE, blanks, joins, loudness, probe, ssim, stills } from "../media/measure.ts";
import { filmSeconds } from "../media/mix.ts";
import { type CheckReport, entries, type Finding, report, span } from "./report.ts";

/** One file per format. */
export type FormatFiles = Partial<Record<FormatId, string>>;

const fixed = (n: number, digits = 2) => n.toFixed(digits);

/** Each format's file holds the film's frames, at the format's size. */
export async function checkLength(
  input: { film: BeatFilm; files: FormatFiles },
  exec: Exec = localExec,
): Promise<CheckReport> {
  const { film } = input;
  const want = toFrame(filmSeconds(film), film.fps);
  const findings: Finding[] = [];
  for (const [format, file] of entries(input.files)) {
    const v = (await probe(file, exec)).video;
    const size = film.formats[format];
    const frames = v?.frames ?? 0;
    const sized = !!v && !!size && v.w === size.w && v.h === size.h;
    findings.push({
      ok: frames === want && sized,
      subject: file,
      format,
      message: `${frames} frames at ${v ? `${v.w}x${v.h}` : "no picture"}; the film is ${want} frames at ${size ? `${size.w}x${size.h}` : "an undeclared size"}`,
    });
  }
  return report("length", findings);
}

export interface LoudnessLimits {
  /** Integrated loudness target, LUFS. */
  target: number;
  /** How far from the target, LU; 0.5 by default (AC5). */
  tolerance?: number;
  /** True-peak ceiling, dBTP. */
  maxDbtp: number;
}

/** Each file's integrated loudness and true peak against the limits. */
export async function checkLoudness(
  input: { files: readonly string[]; limits: LoudnessLimits },
  exec: Exec = localExec,
): Promise<CheckReport> {
  const { target, maxDbtp } = input.limits;
  const tolerance = input.limits.tolerance ?? 0.5;
  const findings: Finding[] = [];
  for (const file of input.files) {
    const l = await loudness(file, exec);
    findings.push({
      ok: Math.abs(l.lufs - target) <= tolerance && l.dbtp <= maxDbtp,
      subject: file,
      message: `${fixed(l.lufs, 1)} LUFS (${target} ± ${tolerance}), ${fixed(l.dbtp, 1)} dBTP (at most ${maxDbtp})`,
    });
  }
  return report("loudness", findings);
}

/** A cut as an edit list publishes it: its frame and the % of pixels that change across it. */
export interface PublishedJoin {
  frame: number;
  pct: number;
}

/** Each format's cuts, measured on its file, against the published table. */
export async function checkJoins(
  input: {
    files: FormatFiles;
    published: Partial<Record<FormatId, readonly PublishedJoin[]>>;
    /** Percentage points; 0.5 by default (AC5). */
    tolerance?: number;
  },
  exec: Exec = localExec,
): Promise<CheckReport> {
  const tolerance = input.tolerance ?? 0.5;
  const findings: Finding[] = [];
  for (const [format, file] of entries(input.files)) {
    const published = input.published[format] ?? [];
    if (published.length === 0) {
      findings.push({
        ok: false,
        subject: file,
        format,
        message: "no published joins to hold it to",
      });
      continue;
    }
    const measured = await joins(
      file,
      published.map((p) => p.frame),
      exec,
    );
    for (const [i, m] of measured.entries()) {
      const want = published[i]?.pct ?? Number.NaN;
      findings.push({
        ok: Math.abs(m.pct - want) <= tolerance,
        subject: `cut at frame ${m.frame}`,
        format,
        message: `${fixed(m.pct)} % (published ${fixed(want)} % ± ${tolerance}); before ${fixed(m.before)} %, after ${fixed(m.after)} %`,
      });
    }
  }
  return report("joins", findings);
}

/** The SSIM every sampled frame must reach (AC5). */
export const SSIM_FLOOR = 0.99;

/**
 * Each format's render against its approved one, frame by frame on a sample: one frame every
 * `every` frames (one a second by default), each at least `floor`.
 */
export async function checkPicture(
  input: {
    pairs: Partial<Record<FormatId, { candidate: string; reference: string }>>;
    every?: number;
    floor?: number;
  },
  exec: Exec = localExec,
): Promise<CheckReport> {
  const floor = input.floor ?? SSIM_FLOOR;
  const findings: Finding[] = [];
  for (const [format, pair] of entries(input.pairs)) {
    const v = (await probe(pair.candidate, exec)).video;
    if (!v) {
      findings.push({ ok: false, subject: pair.candidate, format, message: "no picture" });
      continue;
    }
    const step = input.every ?? Math.round(v.fps);
    const sample = Array.from({ length: Math.ceil(v.frames / step) }, (_, i) => i * step);
    const scores = await ssim(pair.candidate, pair.reference, sample, exec);
    const low = scores.filter((s) => s.ssim < floor);
    const worst = scores.reduce(
      (a, b) => (b.ssim < a.ssim ? b : a),
      scores[0] ?? { frame: 0, ssim: 0 },
    );
    findings.push({
      ok: low.length === 0 && scores.length > 0,
      subject: pair.candidate,
      format,
      message:
        `${scores.length} sampled frames, lowest SSIM ${fixed(worst.ssim, 4)} at frame ${worst.frame} (at least ${floor})` +
        (low.length ? `; under it: ${low.map((s) => s.frame).join(", ")}` : ""),
    });
  }
  return report("picture", findings);
}

/** The longest a picture may hold still, seconds (A7), and freezedetect's noise floor. */
export const MAX_STILL_SECONDS = 1;
export const FREEZE_NOISE = 0.0008;

/**
 * No still over a second in any format (ffmpeg `freezedetect`, n = 0.0008, d = 1). freezedetect
 * reports a still of exactly a second too; "over" means longer, so that one passes.
 */
export async function checkFreeze(
  input: { files: FormatFiles },
  exec: Exec = localExec,
): Promise<CheckReport> {
  const findings: Finding[] = [];
  for (const [format, file] of entries(input.files)) {
    const found = (
      await stills(file, { noise: FREEZE_NOISE, minSeconds: MAX_STILL_SECONDS }, exec)
    ).filter((s) => s.end - s.start > MAX_STILL_SECONDS + 1e-3);
    findings.push(
      ...found.map((s) => ({
        ok: false,
        subject: file,
        format,
        message: `holds still from ${fixed(s.start, 3)} s to ${fixed(s.end, 3)} s (${fixed(s.end - s.start)} s; at most ${MAX_STILL_SECONDS} s)`,
      })),
    );
    if (found.length === 0) {
      findings.push({
        ok: true,
        subject: file,
        format,
        message: `no still over ${MAX_STILL_SECONDS} s`,
      });
    }
  }
  return report("freeze", findings);
}

/**
 * Every format's frames, counted white and black (within `BLANK_TOLERANCE` of 255 or 0 on every
 * channel of every pixel): any white frame fails, and so does a black one outside the spans the
 * film marks as intended black.
 */
export async function checkBlank(
  input: { film: Pick<Film, "fps" | "intendedBlack">; files: FormatFiles },
  exec: Exec = localExec,
): Promise<CheckReport> {
  const { fps, intendedBlack = [] } = input.film;
  const intended = (frame: number) =>
    intendedBlack.some((s) => toFrame(s.from, fps) <= frame && frame < toFrame(s.to, fps));
  const findings: Finding[] = [];
  for (const [format, file] of entries(input.files)) {
    const found = await blanks(file, {}, exec);
    const stray = found.black.filter((f) => !intended(f));
    findings.push({
      ok: found.white.length === 0 && stray.length === 0,
      subject: file,
      format,
      message:
        `${found.frames} frames: ${found.white.length} white, ${found.black.length} black (${found.black.length - stray.length} inside intended black; within ${BLANK_TOLERANCE} of 255 or 0)` +
        (found.white.length ? `; white at ${span(found.white)}` : "") +
        (stray.length ? `; black outside intended black at ${span(stray)}` : ""),
    });
  }
  return report("blank", findings);
}
