/**
 * The checks run on rendered files: length (AC5: every format holds the film's frames at its
 * size), loudness (−16.0 ± 0.5 LUFS, a true-peak ceiling), joins (each cut within ± 0.5 points of
 * the published table), picture (SSIM ≥ 0.99 per sampled frame against the approved render),
 * freeze (A7) and motion (on the pixels): a still or nearly still stretch over 1 s is a warning and
 * over 2.5 s fails (D119), and motion holds the film still for at most 30 %; and
 * blank (no pure-white frame, and no pure-black one outside the film's intended black).
 */
import type { BeatFilm, Film, FormatId, StillSpan } from "@framevise/spec";
import { toFrame } from "../cues/index.ts";
import { type Exec, localExec } from "../media/exec.ts";
import {
  BLANK_TOLERANCE,
  blanks,
  joins,
  loudness,
  MOTION_RATE,
  MOTION_SIDE,
  motion,
  nearStills,
  probe,
  ShortReadError,
  type Still,
  type StillMeasure,
  ssim,
  stillness,
  stills,
  wholePicture,
} from "../media/measure.ts";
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
    try {
      await wholePicture(file, exec);
    } catch (e) {
      if (!(e instanceof ShortReadError)) throw e;
      findings.push({ ok: false, subject: file, format, message: e.message });
      continue;
    }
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

/** How far from its target loudness may be, LU (AC5). */
export const LOUDNESS_TOLERANCE = 0.5;

/** How far under the ceiling a correction of an encoded sound aims its peak, dB. */
export const CORRECTION_STEP = 0.2;
/**
 * How far under the ceiling a peak still stands at it, dB: the step the correction aims under,
 * and one more for what the encoder does to the corrected sound.
 */
export const CEILING_TOLERANCE = 2 * CORRECTION_STEP;
/** At or under this, LUFS, a file is silent: no block of it passes the meter's gate. */
export const SILENT_LUFS = -70;

/** What is wrong with a silent sound, and what a person can do. */
export const TOO_QUIET =
  "it is too quiet to be heard: use louder files or raise the effects' gainDb";

type Measured = { lufs: number; dbtp: number };
type Targets = { target: number; maxDbtp: number; tolerance?: number };

/**
 * Whether a mix of effects alone is under its target because its clicks can be no louder: its
 * peaks stand at the ceiling.
 */
export function asLoudAsClicks(
  { lufs, dbtp }: Measured,
  { target, maxDbtp, tolerance = LOUDNESS_TOLERANCE }: Targets,
): boolean {
  return (
    lufs < target - tolerance &&
    dbtp <= maxDbtp + 1e-9 &&
    dbtp >= maxDbtp - CEILING_TOLERANCE - 1e-9
  );
}

/**
 * The one rule an encoded sound is held to, by `assemble` as it corrects it and by the loudness
 * check: within its limits, or, when not, which limit it misses and what a person can do.
 */
export function judgeSound(
  measured: Measured,
  limits: Targets,
  clicksOnly: boolean,
): { ok: boolean; clicks: boolean; unmet?: string } {
  const { lufs, dbtp } = measured;
  const { target, maxDbtp, tolerance = LOUDNESS_TOLERANCE } = limits;
  const clicks = clicksOnly && asLoudAsClicks(measured, limits);
  if (clicks || (Math.abs(lufs - target) <= tolerance && dbtp <= maxDbtp)) {
    return { ok: true, clicks };
  }
  const at = `it is ${fixed(lufs, 1)} LUFS`;
  const unmet =
    lufs <= SILENT_LUFS
      ? TOO_QUIET
      : dbtp > maxDbtp
        ? `its peaks reach ${fixed(dbtp, 1)} dBTP, over the ceiling of ${maxDbtp}: lower the gainDb of the loudest effect`
        : lufs > target
          ? `${at}, over the target of ${target}: lower the effects' gainDb`
          : dbtp >= maxDbtp - CEILING_TOLERANCE
            ? `${at}, under the target of ${target}, and its peaks already stand at the ceiling of ${maxDbtp}: lower the gainDb of the sharpest effect, or use a less sharp sound`
            : `${at}, under the target of ${target}: use louder files or raise the effects' gainDb`;
  return { ok: false, clicks, unmet };
}

/** Each file's integrated loudness and true peak against the limits. */
export async function checkLoudness(
  input: {
    files: readonly string[];
    limits: LoudnessLimits;
    /** The film has effects and neither voice nor music: a few sharp clicks cannot reach a target. */
    clicksOnly?: boolean;
  },
  exec: Exec = localExec,
): Promise<CheckReport> {
  const { target, maxDbtp } = input.limits;
  const tolerance = input.limits.tolerance ?? LOUDNESS_TOLERANCE;
  const findings: Finding[] = [];
  for (const file of input.files) {
    const l = await loudness(file, exec);
    const judged = judgeSound(l, input.limits, input.clicksOnly === true);
    findings.push({
      ok: judged.ok,
      subject: file,
      message: judged.clicks
        ? `${fixed(l.lufs, 1)} LUFS, as loud as its clicks allow: its peaks stand at the ceiling, ${fixed(l.dbtp, 1)} dBTP (the ceiling is ${maxDbtp}), and it has no voice or music to carry ${target}`
        : `${fixed(l.lufs, 1)} LUFS (${target} ± ${tolerance}), ${fixed(l.dbtp, 1)} dBTP (at most ${maxDbtp})${judged.unmet ? `; ${judged.unmet}` : ""}`,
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

/**
 * A rest, a stretch still or nearly still, judged alike by freeze and motion (D119): over
 * `REST_WARN_SECONDS` it is a warning, over `MAX_STILL_SECONDS` it fails unless declared.
 */
export const REST_WARN_SECONDS = 1;
export const MAX_STILL_SECONDS = 2.5;
export const MAX_NEAR_STILL_SECONDS = MAX_STILL_SECONDS;
/** freezedetect's noise floor. */
export const FREEZE_NOISE = 0.0008;

/**
 * The declared spans a stretch overlaps, and whether they cover all of it but a frame of rounding
 * (D77). A stretch they cover passes; any other is judged whole, so a declaration buys
 * no allowance beside it or between two spans.
 */
function declaredOver(
  s: Still,
  declared: readonly StillSpan[],
  frame: number,
): { spans: StillSpan[]; covered: boolean } {
  const spans = declared
    .filter((d) => d.from < s.end && d.to > s.start)
    .sort((a, b) => a.from - b.from);
  let at = s.start;
  let open = 0;
  for (const d of spans) {
    open += Math.max(0, d.from - at);
    at = Math.max(at, d.to);
  }
  open += Math.max(0, s.end - at);
  return { spans, covered: spans.length > 0 && open <= frame + 1e-6 };
}

const stretch = (s: Still) => `${fixed(s.start, 3)} s to ${fixed(s.end, 3)} s`;
const inside = (d: StillSpan) =>
  `inside the intended still from ${d.from} s to ${d.to} s: ${d.reason}`;
/** What a failing stretch adds when declared spans cover only part of it. */
const partly = (spans: readonly StillSpan[]) =>
  spans.length === 0
    ? ""
    : `; the intended still${spans.length > 1 ? "s" : ""} ${spans.map((d) => `from ${d.from} s to ${d.to} s`).join(" and ")} cover${spans.length > 1 ? "" : "s"} only part of it`;

/** Whether a stretch lasts longer than `seconds`, past float noise. */
const longer = (s: Still, seconds: number) => s.end - s.start > seconds + 1e-3;

/** A rest to look at: it passes, and says so, naming spans that cover only part of it. */
const warned = (
  s: Still,
  message: string,
  spans: readonly StillSpan[],
): Pick<Finding, "ok" | "message" | "note"> => ({
  ok: true,
  message: `${message} (${fixed(s.end - s.start)} s): over ${REST_WARN_SECONDS} s, a warning; over ${MAX_STILL_SECONDS} s fails${partly(spans)}`,
  note: `a rest of ${fixed(s.end - s.start)} s`,
});

/**
 * Stills in any format (ffmpeg `freezedetect`, n = 0.0008, d = 1), judged as rests. freezedetect
 * reports a still of exactly a second too; "over" means longer, so that one passes unsaid. A still
 * the spans the film declares as intended still cover passes with their reasons; any other over
 * `MAX_STILL_SECONDS` fails whole, and a shorter one is a warning.
 */
export async function checkFreeze(
  input: { files: FormatFiles; film?: Pick<Film, "intendedStill"> },
  exec: Exec = localExec,
): Promise<CheckReport> {
  const declared = input.film?.intendedStill ?? [];
  const findings: Finding[] = [];
  for (const [format, file] of entries(input.files)) {
    if (((await probe(file, exec)).video?.frames ?? 0) < 2) {
      findings.push({ ok: null, subject: file, format, message: "one frame: no freeze to judge" });
      continue;
    }
    const over = (
      await stills(file, { noise: FREEZE_NOISE, minSeconds: REST_WARN_SECONDS }, exec)
    ).filter((s) => longer(s, REST_WARN_SECONDS));
    // A frame of rounding, read only when a declared span is in play.
    const fps = over.some((s) => declaredOver(s, declared, 0).spans.length > 0)
      ? (await probe(file, exec)).video?.fps
      : undefined;
    const judged = over.map((s) => ({ s, ...declaredOver(s, declared, fps ? 1 / fps : 0) }));
    for (const { s, spans } of judged.filter((j) => j.covered)) {
      findings.push(
        ...spans.map((d) => ({
          ok: true,
          subject: file,
          format,
          message: `holds still from ${stretch(s)}, ${inside(d)}`,
        })),
      );
    }
    const open = judged.filter((j) => !j.covered);
    const found = open.filter((j) => longer(j.s, MAX_STILL_SECONDS));
    findings.push(
      ...open
        .filter((j) => !found.includes(j))
        .map(({ s, spans }) => ({
          ...warned(s, `holds still from ${stretch(s)}`, spans),
          subject: file,
          format,
        })),
    );
    findings.push(
      ...found.map(({ s, spans }) => ({
        ok: false,
        subject: file,
        format,
        message: `holds still from ${stretch(s)} (${fixed(s.end - s.start)} s; at most ${MAX_STILL_SECONDS} s)${partly(spans)}`,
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
 * Motion on the rendered pixels, beside freeze (D58 and D77, lab round 6 § 1). Each
 * change is measured per 1/30 s (`MOTION_RATE`: at 60 fps a frame's change is doubled, at 24 fps
 * cut by a fifth) on frames averaged down to a `MOTION_SIDE` px short side, at 16 bits so it is
 * compared before it is rounded to a whole level, by two measures:
 * - the largest change of any area, under `MOTION_FLOOR`: a slow pan or push. A still panned
 *   1 px a frame at 1080p (1.6 % of its width a second) changes by at most 16, a test pattern, a
 *   fractal or a frame of the hash map alike; panned 2 px a frame it changes by 31. A still under
 *   grain or heavy compression changes by 1-11;
 * - the share of the frame changing by over `MOTION_CHANGE`, under `MOTION_SHARE`: only a small
 *   part moves on a still field. Typing alone on a still screen is nearly still, like a lone
 *   cursor (D77): code typed in Menlo 28 px at 1080p changes at
 *   most 0.09 % of the frame (40 px, 0.13 %), a cursor blinking or a small dot crossing a slide
 *   under 0.1 %. A screencast keeps its picture moving or declares the stretch. The share is the
 *   highest at which the approved masters pass and the lab's debounce screencast fails only its
 *   opening hold: at 0.30 % it also fails 8.87-9.93 s, where one frame (9.5 s) changes 27 of its
 *   9216 px (0.293 %). The masters pass at any share up to 2 %. A change of over 2, not 4, counts a
 *   caption's word highlight, whose soft edges change by 3-4 (0.39-0.41 % of the frame).
 * A frame is quiet when either holds; a quiet stretch is a rest, judged as freeze judges a still,
 * unless the film's `intendedStill` covers all of it. Calibrated on the hash map's
 * approved masters: their longest quiet stretch is 0.27 s (16:9; 0.27 s in 1:1, 0.17 s in 9:16;
 * 0.25 s and 0.33 s for 10 s of 16:9 resampled to 60 and 24 fps). Of the three OpenMontage films'
 * near-static time by the lab's measure (freezedetect n = 0.003 over 1 s), it covers 9.4 of
 * 24.2 s, 29.4 of 38.8 s and 5.3 of 5.3 s. In the debounce screencast it fails only the 1.9 s
 * opening hold (declare such holds); its longest other quiet stretch is 0.97 s.
 */
export const MOTION_FLOOR = 20;
export const MOTION_CHANGE = 2;
export const MOTION_SHARE = 0.0029;
/**
 * What the still share counts: a moment stands still when, in the next half second, no frame
 * differs from it by over 8 of 255 on 1 % of the picture. It is what a viewer sees, where the
 * quiet frame pairs above are not: a film drawn on twos or threes reads as moving.
 */
export const STILL_MEASURE: StillMeasure = { seconds: 0.5, levels: 8, area: 0.01 };
/** The most of a film that may stand still, declared holds included (D90). */
export const MAX_STILL_SHARE = 0.3;

/**
 * Nearly still stretches in any format, judged as rests outside the spans the film declares as
 * intended still. A stretch over `REST_WARN_SECONDS` that the declared spans cover, all but a
 * frame, passes with each span's reason; any other over `MAX_NEAR_STILL_SECONDS` fails whole,
 * naming spans that cover only part of it, and a shorter one is a warning; a format with no
 * failure passes, naming its longest stretch not covered.
 *
 * Each format also gets one finding on the share of the file that stands still (`STILL_MEASURE`),
 * at most `MAX_STILL_SHARE`: short holds count, and so do declared ones, since a declaration
 * excuses a long stretch and never the total (D90). `share: false`
 * leaves it out, for a file that is not a whole film (one beat's render).
 */
export async function checkMotion(
  input: { files: FormatFiles; film?: Pick<Film, "intendedStill">; share?: boolean },
  exec: Exec = localExec,
): Promise<CheckReport> {
  const declared = input.film?.intendedStill ?? [];
  const limits = `quiet when no area changes by ${MOTION_FLOOR} of 255, or under ${Number((MOTION_SHARE * 100).toFixed(2))} % of the frame by over ${MOTION_CHANGE}, per 1/${MOTION_RATE} s at a ${MOTION_SIDE} px short side; at most ${MAX_NEAR_STILL_SECONDS} s`;
  const findings: Finding[] = [];
  for (const [format, file] of entries(input.files)) {
    const m = await motion(file, { over: MOTION_CHANGE }, exec);
    const judged = nearStills(m, { floor: MOTION_FLOOR, share: MOTION_SHARE }).map((s) => ({
      s,
      over: longer(s, REST_WARN_SECONDS),
      ...declaredOver(s, declared, 1 / m.fps),
    }));
    for (const { s, spans } of judged.filter((j) => j.over && j.covered)) {
      findings.push(
        ...spans.map((d) => ({
          ok: true,
          subject: file,
          format,
          message: `nearly still from ${stretch(s)}, ${inside(d)}`,
        })),
      );
    }
    const loose = judged.filter((j) => !j.covered);
    const found = loose.filter((j) => longer(j.s, MAX_NEAR_STILL_SECONDS));
    findings.push(
      ...loose
        .filter((j) => j.over && !found.includes(j))
        .map(({ s, spans }) => ({
          ...warned(s, `nearly still from ${stretch(s)}`, spans),
          subject: file,
          format,
        })),
    );
    findings.push(
      ...found.map(({ s, spans }) => ({
        ok: false,
        subject: file,
        format,
        message: `nearly still from ${stretch(s)} (${fixed(s.end - s.start)} s; ${limits})${partly(spans)}`,
      })),
    );
    if (m.changes.length === 0) {
      findings.push({ ok: null, subject: file, format, message: "one frame: no motion to judge" });
    } else if (found.length === 0) {
      const longest = loose.reduce<Still | undefined>(
        (a, { s: b }) => (a && a.end - a.start >= b.end - b.start ? a : b),
        undefined,
      );
      findings.push({
        ok: true,
        subject: file,
        format,
        message:
          `no nearly still stretch over ${MAX_NEAR_STILL_SECONDS} s (${limits})` +
          (longest
            ? `; the longest is ${fixed(longest.end - longest.start)} s from ${fixed(longest.start, 3)} s`
            : ""),
      });
    }
    if (input.share !== false) {
      findings.push({ ...(await stillShare(file, exec)), subject: file, format });
    }
  }
  return report("motion", findings);
}

/** The share of the picture's moments that stand still. */
async function stillShare(file: string, exec: Exec): Promise<Pick<Finding, "ok" | "message">> {
  const { fps, moments, still } = await stillness(file, STILL_MEASURE, exec);
  const { seconds, levels, area } = STILL_MEASURE;
  if (moments === 0) {
    return { ok: null, message: `under ${seconds} s long: no share of a film to judge` };
  }
  const share = still / moments;
  return {
    ok: share <= MAX_STILL_SHARE + 1e-9,
    message: `still for ${fixed(share * 100, 1)} % of the film (${fixed(still / fps)} of ${fixed(moments / fps)} s: nothing changes by over ${levels} of 255 on ${area * 100} % of the picture within ${seconds} s; declared holds included; at most ${MAX_STILL_SHARE * 100} %)`,
  };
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
      // With no frame there is nothing to count blank.
      ok: found.frames === 0 ? null : found.white.length === 0 && stray.length === 0,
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
