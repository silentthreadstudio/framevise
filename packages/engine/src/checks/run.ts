/**
 * The checks over a film folder: each kind finds what it judges among the folder's files and runs.
 * Which checks have something to judge follows from what is in the folder, never from what kind of
 * film it is. A kind with no input answers with a finding that is not judged (`ok: null`), never
 * with a pass.
 *
 * The files, by their paths in the folder:
 * - `film/renders/<film>-<format>.mp4`: the deliverable, with `-share` for its share copy;
 * - `<beat dir>/renders/<beat>-<format>.mp4`: a beat's render, judged for length, blank, freeze,
 *   motion and floors in a format that has no deliverable;
 * - `cues.json`: the cue table, which must be what the film's files give now;
 * - `sound/stems/voice.wav`: the voice stem.
 *
 * Loudness is read on deliverables only (D68). Joins and picture compare against a published table
 * and an approved render, which a film folder does not hold, and determinism renders compositions:
 * none of the three is judged here.
 *
 * A render or stem older than any of the film's own files is not judged: it may show the film as
 * it was. One already taken as current on this same film is current still, whatever its times say
 * (`accepted`).
 * Sound that ffmpeg cannot decode without an error fails the check that reads it. A file that may
 * not be read is not judged. What a check reads in `manifest.jsonl` is listed in its report.
 * A file is read only as the film reader reads one (`find`): a regular file inside the folder, with
 * no other hard link. One larger than its limit is not judged, and nothing of a film too large to
 * read (`FilmTooLarge`).
 * One that is newer may still have been made from something else, which nothing records yet.
 */
import { createHash } from "node:crypto";
import { accessSync, closeSync, constants, lstatSync, realpathSync, statSync } from "node:fs";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import {
  type BeatFilm,
  type Film,
  type FormatId,
  type StillSpan,
  voiceSource,
} from "@framevise/spec";
import { fileFault, readAtMost } from "../client/registry.ts";
import { buildCues, type CueTable, toFrame } from "../cues/index.ts";
import { inside, openSource } from "../film/confine.ts";
import {
  DELIVERABLE_RENDERS,
  FILM_MAX_BYTES,
  FILM_MAX_FILES,
  type FilmState,
  FilmTooLarge,
  filmState,
  gibibytes,
  TEXT_MAX_BYTES,
  unreadable,
} from "../film/fingerprint.ts";
import type { FilmFolder } from "../film/read.ts";
import { MANIFEST, readManifest } from "../manifest/index.ts";
import { type Exec, localExec } from "../media/exec.ts";
import {
  ATTACK_WINDOW,
  BLANK_TOLERANCE,
  CUT_WINDOW,
  DecodeError,
  HARD_RISE,
  HIT_LEVEL,
  LEVEL_BLOCK,
  MOTION_RATE,
  MOTION_SIDE,
  ONSET_LEVEL,
  probe,
  REGION_SIDE,
  SAMPLE_RATE,
  ShortReadError,
  spanPeak,
  wholePicture,
  wholeSound,
} from "../media/measure.ts";
import { beatStarts, filmSeconds, type MixPlan, placeEffects } from "../media/mix.ts";
import { RefusalError } from "../process/index.ts";
import { checkContinuity } from "./continuity.ts";
import { checkCueRange, checkSync, SYNC_FRAMES } from "./cues.ts";
import {
  BOX_CELL,
  BOX_SHARE,
  BOX_SPREAD,
  BOX_TONE,
  checkFadeBoxes,
  type Transition,
} from "./fades.ts";
import { CAP_PER_X, checkFloors, MIN_TEXT_CAP_PX, RASTER_TOLERANCE_PX } from "./floors.ts";
import { checkOnsets, ONSET_FRAMES, ONSET_TARGET, type OnsetEffect } from "./onsets.ts";
import {
  checkReadingTime,
  READING_MARGIN_SECONDS,
  READING_TIGHT_SHARE,
  READING_WORDS_PER_SECOND,
} from "./reading.ts";
import {
  checkBlank,
  checkFreeze,
  checkLength,
  checkLoudness,
  checkMotion,
  type FormatFiles,
  FREEZE_NOISE,
  LOUDNESS_TOLERANCE,
  MAX_NEAR_STILL_SECONDS,
  MAX_STILL_SECONDS,
  MAX_STILL_SHARE,
  MOTION_CHANGE,
  MOTION_FLOOR,
  MOTION_SHARE,
  STILL_MEASURE,
} from "./renders.ts";
import type { CheckKind, CheckReport, Finding } from "./report.ts";
import { checkVoiceCuts, judged, SILENCE_DBFS } from "./voice.ts";
import { checkWordCuts, WORD_TOLERANCE } from "./words.ts";

/** Where a film keeps its deliverables. */
export const DELIVERABLES_DIR = DELIVERABLE_RENDERS;
/** Where a film keeps its voice stem. */
export const VOICE_STEM = "sound/stems/voice.wav";
const CUES = "cues.json";
/** How far (s) from an effect's time a picture cue may sit and be its cue: 1.5 frames at 30 fps. */
const CUE_REACH = 0.05;

/**
 * The loudest sample an effect's played span must pass, dBFS: under it there is no sound to time.
 * The quietest span the hash map plays peaks at -36 dBFS, and a silent or cut file at -80 or less.
 */
export const EFFECT_FLOOR_DBFS = -60;
/**
 * How far under its own file's peak an effect's played span may peak, dB: further, and what it plays
 * is the hiss before or after the sound. Of the hash map's 223 effects, the furthest under is 29.1
 * (a key click played for 83 ms); hiss at -56 dBFS after a -18 dBFS hit is 38 under.
 */
export const EFFECT_UNDER_PEAK_DB = 34;
/**
 * The same span once its `gainDb` is applied: under it nobody hears the effect. The hash map's
 * quietest effect as mixed peaks at -55 dBFS.
 */
export const HEARD_FLOOR_DBFS = -80;
/** The most of `cues.json` that is read. The hash map's holds 151 kB. */
export const CUES_MAX_BYTES = 4 * 2 ** 20;
/** The most of the manifest that is read, some 30 000 rows. */
export const MANIFEST_MAX_BYTES = 16 * 2 ** 20;
/**
 * The longest effect file that is timed: its samples are decoded into memory and read through at
 * once, which holds the engine.
 */
export const EFFECT_MAX_SECONDS = 600;
/**
 * The hash of `floors.ts`, whose limits are its own: a change to them changes `CHECKS_VERSION`
 * through it. `run.test.ts` holds it to the file.
 */
export const FLOORS_SOURCE = "b747b0c37dcf0bce";

/** Raise it when a check comes to judge another way under the same limits. */
const RULES = 4;
/**
 * The checks and their limits: a report cell made by another version of them is not judged. A film's
 * own limits are in its files.
 */
export const CHECKS_VERSION = createHash("sha256")
  .update(
    JSON.stringify([
      RULES,
      FLOORS_SOURCE,
      [EFFECT_FLOOR_DBFS, EFFECT_UNDER_PEAK_DB, HEARD_FLOOR_DBFS, HIT_LEVEL, HARD_RISE],
      [ATTACK_WINDOW],
      [FREEZE_NOISE, MAX_STILL_SECONDS, MAX_NEAR_STILL_SECONDS, MAX_STILL_SHARE, STILL_MEASURE],
      [MOTION_CHANGE, MOTION_FLOOR, MOTION_SHARE, MOTION_RATE, MOTION_SIDE, BLANK_TOLERANCE],
      [LOUDNESS_TOLERANCE, SYNC_FRAMES, CUE_REACH, ONSET_FRAMES, ONSET_TARGET, ONSET_LEVEL],
      [SILENCE_DBFS, CUT_WINDOW, LEVEL_BLOCK, SAMPLE_RATE, WORD_TOLERANCE],
      [MIN_TEXT_CAP_PX, RASTER_TOLERANCE_PX, CAP_PER_X],
      [BOX_CELL, BOX_SHARE, BOX_SPREAD, BOX_TONE, REGION_SIDE],
      [FILM_MAX_BYTES, FILM_MAX_FILES, TEXT_MAX_BYTES, CUES_MAX_BYTES, MANIFEST_MAX_BYTES],
      [EFFECT_MAX_SECONDS],
      [READING_WORDS_PER_SECOND, READING_MARGIN_SECONDS, READING_TIGHT_SHARE],
    ]),
  )
  .digest("hex")
  .slice(0, 16);

export interface CheckRunOptions {
  /** One of the film's formats; all of them when absent. */
  format?: FormatId;
  /** Hears of each kind finished. */
  onReport?: (report: CheckReport) => void;
  /** Stops the run between kinds; its programs stop by the signal they run under. */
  signal?: AbortSignal;
  /**
   * Whether the file at a path, with the bytes it holds, was taken as made from this same film
   * before: what its times would only guess, its content has shown.
   */
  accepted?: (path: string) => boolean | Promise<boolean>;
  /** The folder as it was just read; read here when absent. */
  state?: FilmState;
  /** The most any one judged file may hold; `FILM_MAX_BYTES` when absent. */
  maxBytes?: number | undefined;
}

interface Context {
  folder: FilmFolder;
  formats: FormatId[];
  exec: Exec;
  /** The newest of the files the film is made from. */
  newest: FilmState["newest"];
  /** The paths of the files the kind running has judged. */
  judged: Set<string>;
  /** The file the manifest gave each asset the kind running looked up; null: none. */
  assets: Map<string, string | null>;
  accepted: (path: string) => boolean | Promise<boolean>;
  maxBytes: number;
  /** The renders and stem the kind running has taken as current. */
  current: Set<string>;
}

type Check = (context: Context) => Promise<Finding[]>;

const unjudged = (subject: string, message: string): Finding => ({ ok: null, subject, message });
const failed = (subject: string, message: string): Finding => ({ ok: false, subject, message });

/** The film when it is cut from beats, which gives it a length and beat boundaries. */
const beatFilm = (film: Film): BeatFilm | undefined => ("beats" in film ? film : undefined);
const NO_BEATS = "the film has no beats";

/** Why nothing at a path may be judged: it fails, or (`ok: null`) it is not judged. */
interface Barred {
  why: string;
  ok: false | null;
}

const UNREADABLE: Barred = { why: "cannot be read: permission denied", ok: null };

const size = (bytes: number) =>
  bytes >= 2 ** 20 && bytes < 2 ** 30 ? `${bytes / 2 ** 20} MiB` : gibibytes(bytes);

/**
 * A file of the film: its path when the film reader takes it (a regular file inside the folder, no
 * other hard link) and it holds no more than `maxBytes`, why no check may read it when something
 * else is there, undefined when nothing is. It opens nothing but such a file, and does not wait.
 */
export function find(
  dir: string,
  path: string,
  maxBytes: number = FILM_MAX_BYTES,
): { file: string } | Barred | undefined {
  const file = join(dir, path);
  try {
    lstatSync(file);
  } catch (e) {
    return unreadable(e) ? UNREADABLE : undefined;
  }
  try {
    const root = realpathSync.native(dir);
    const real = realpathSync.native(file);
    if (!inside(root, real)) return { why: "resolves outside the film folder", ok: false };
    const stat = statSync(real);
    const fault = fileFault(stat);
    if (fault) return { why: fault, ok: false };
    if (stat.size > maxBytes) {
      return { why: `is larger than ${size(maxBytes)}, the most a check reads`, ok: null };
    }
    accessSync(real, constants.R_OK);
    const source = openSource(root, real);
    if ("why" in source) return { why: source.why, ok: false };
    closeSync(source.fd);
    return { file };
  } catch (e) {
    return unreadable(e) ? UNREADABLE : { why: "is a link that leads nowhere", ok: false };
  }
}

/** The bytes of a small file of the film, read from the very file `find` would pass. */
export function readRecord(
  dir: string,
  path: string,
  maxBytes: number,
): { bytes: Buffer } | Barred | undefined {
  const found = find(dir, path, maxBytes);
  if (!found || "why" in found) return found;
  const root = realpathSync.native(dir);
  const source = openSource(root, realpathSync.native(found.file));
  if ("why" in source) return { why: source.why, ok: false };
  try {
    const bytes = readAtMost(source.fd, maxBytes);
    // It may have grown since it was looked at.
    return bytes
      ? { bytes }
      : { why: `is larger than ${size(maxBytes)}, the most a check reads`, ok: null };
  } finally {
    closeSync(source.fd);
  }
}

/** The finding on a path that may not be judged. */
const barred = (path: string, { ok, why }: Barred): Finding => ({
  ok,
  subject: path,
  message: why,
});

/** Why a file's sound does not decode whole, when it has one that does not. */
async function damaged(file: string, exec: Exec): Promise<string | undefined> {
  if (!(await probe(file, exec)).audio) return undefined;
  try {
    await wholeSound(file, exec);
  } catch (e) {
    if (!(e instanceof DecodeError)) throw e;
    return e.message;
  }
  return undefined;
}

/** Why a file may not be judged for holding more than one stream of a sort, when it does. */
async function manyStreams(
  file: string,
  sort: "picture" | "sound",
  exec: Exec,
): Promise<string | undefined> {
  const p = await probe(file, exec);
  const n = sort === "picture" ? p.pictureStreams : p.soundStreams;
  if (n === undefined) return undefined;
  return `holds ${n} ${sort} streams and only the first would be judged, while a player may play another: make it again with one`;
}

/** Why a file's sound may not be judged: more than one stream, or one that does not decode. */
async function unsound(file: string, exec: Exec): Promise<string | undefined> {
  return (await manyStreams(file, "sound", exec)) ?? (await damaged(file, exec));
}

/**
 * The finding on a render that is not older than the film's files: none. An older one is not
 * judged, naming the file that is newer and how to make the render again.
 */
async function stale(
  context: Context,
  path: string,
  file: string,
  again: string,
): Promise<Finding | undefined> {
  const { newest, accepted, current } = context;
  if (!newest || statSync(file).mtimeMs >= newest.at || (await accepted(path))) {
    current.add(path);
    return undefined;
  }
  return unjudged(path, `older than ${newest.path}, so it may show the film as it was: ${again}`);
}

const DELIVERABLE_AGAIN =
  "run framevise render all, then assemble it again (this build has no assemble command)";

const deliverable = (film: Film, format: FormatId, share = false) =>
  `${DELIVERABLES_DIR}/${film.id}-${format}${share ? "-share" : ""}.mp4`;

/** A check of rendered files: the film as those files hold it, and one file per format. */
type FileCheck = (
  film: Film,
  files: FormatFiles,
  whole: boolean,
  exec: Exec,
) => Promise<CheckReport | Finding[]>;

const findingsOf = (r: CheckReport | Finding[]) => (Array.isArray(r) ? r : r.findings);

/**
 * A render through one check. One with no picture fails: a filter over pictures runs clean over a
 * sound file and finds nothing wrong with it. So does one that does not decode whole, naming the
 * first frame that cannot be read.
 */
async function onPicture(
  run: FileCheck,
  film: Film,
  format: FormatId,
  file: string,
  whole: boolean,
  exec: Exec,
): Promise<Finding[]> {
  if (!(await probe(file, exec)).video) return [{ ...failed(file, "has no picture"), format }];
  const many = await manyStreams(file, "picture", exec);
  if (many) return [{ ...failed(file, many), format }];
  try {
    await wholePicture(file, exec);
  } catch (e) {
    if (!(e instanceof ShortReadError)) throw e;
    return [{ ...failed(file, e.message), format }];
  }
  return findingsOf(await run(film, { [format]: file }, whole, exec));
}

/** A span of film seconds as seconds of a render that starts at `start` and lasts `dur`. */
function within<T extends { from: number; to: number }>(
  spans: readonly T[] | undefined,
  start: number,
  dur: number,
): T[] {
  return (spans ?? []).flatMap((s) => {
    const from = Math.max(0, s.from - start);
    const to = Math.min(dur, s.to - start);
    return to > from ? [{ ...s, from, to }] : [];
  });
}

/** Each format's deliverable, else each of its beat renders, through one check of files. */
function onRenders(run: FileCheck): Check {
  return async (context) => {
    const { folder, formats, exec, judged: used } = context;
    const { dir, film } = folder;
    const out: Finding[] = [];
    /** One render: not there to read, older than the film, or judged. */
    const one = async (
      own: Film,
      format: FormatId,
      path: string,
      found: NonNullable<ReturnType<typeof find>>,
      whole: boolean,
      again: string,
    ) => {
      if ("why" in found) return [{ ...barred(path, found), format }];
      const old = await stale(context, path, found.file, again);
      if (old) return [{ ...old, format }];
      return onPicture(run, own, format, found.file, whole, exec);
    };
    for (const format of formats) {
      const path = deliverable(film, format);
      used.add(path);
      const whole = find(dir, path, context.maxBytes);
      if (whole) {
        out.push(...(await one(film, format, path, whole, true, DELIVERABLE_AGAIN)));
        continue;
      }
      const beats = beatFilm(film);
      const starts = beats ? beatStarts(beats) : new Map<string, number>();
      let rendered = 0;
      for (const ref of beats?.beats ?? []) {
        const rel = join(ref.dir, "renders", `${ref.id}-${format}.mp4`);
        used.add(rel);
        const found = find(dir, rel, context.maxBytes);
        if (!found) continue;
        rendered++;
        const start = starts.get(ref.id) ?? 0;
        const own = {
          ...(beats as BeatFilm),
          beats: [ref],
          intendedBlack: within(film.intendedBlack, start, ref.dur),
          intendedStill: within<StillSpan>(film.intendedStill, start, ref.dur),
        };
        const again = `run framevise render ${ref.id}, then make its video again`;
        out.push(...(await one(own, format, rel, found, false, again)));
      }
      const missing = (beats?.beats.length ?? 0) - rendered;
      if (rendered === 0) out.push({ ...unjudged(path, "no render of this format"), format });
      else if (missing > 0) {
        out.push({ ...unjudged(path, `${missing} beats have no render of their own`), format });
      }
    }
    return out;
  };
}

const length: Check = onRenders(async (film, files, _whole, exec) => {
  const beats = beatFilm(film);
  if (!beats) return Object.values(files).map((file) => unjudged(file, NO_BEATS));
  return checkLength({ film: beats, files }, exec);
});

const motion: Check = onRenders(async (film, files, whole, exec) => {
  const { findings } = await checkMotion({ film, files, share: whole }, exec);
  if (whole) return findings;
  const share = Object.values(files).map((file) =>
    unjudged(file, "the still share is of the whole film, and this is one beat's render"),
  );
  return [...findings, ...share];
});

/** Floors reads a frame a second from half a second in: a shorter file has none to read. */
const floors: Check = onRenders(async (film, files, _whole, exec) => {
  const out: Finding[] = [];
  for (const [format, file] of Object.entries(files) as [FormatId, string][]) {
    const v = (await probe(file, exec)).video;
    if (v && v.frames <= Math.floor(Math.round(v.fps) / 2)) {
      out.push({ ...unjudged(file, "too short for a frame to be read"), format });
    } else {
      const { findings } = await checkFloors({ film, files: { [format]: file } }, exec);
      // Frames with no text on them say nothing about its size.
      out.push(
        ...findings.map((f) =>
          f.ok === true && f.message.startsWith("0 text lines") ? { ...f, ok: null } : f,
        ),
      );
    }
  }
  return out;
});

/** Each format's deliverable and share copy against its own target from `film.json`. */
const loudness: Check = async (context) => {
  const { folder, formats, exec, judged: used } = context;
  const { dir, film } = folder;
  const { targetLufs, maxDbtp } = film.sound.mix;
  const out: Finding[] = [];
  const one = async (path: string, target: number): Promise<Finding[]> => {
    used.add(path);
    const found = find(dir, path, context.maxBytes);
    if (!found) return [unjudged(path, "no deliverable of this format")];
    if ("why" in found) return [barred(path, found)];
    const old = await stale(context, path, found.file, DELIVERABLE_AGAIN);
    if (old) return [old];
    if (!(await probe(found.file, exec)).audio) {
      return [unjudged(found.file, "has no sound to measure")];
    }
    const broken = await unsound(found.file, exec);
    if (broken) return [failed(found.file, broken)];
    const limits = { target, maxDbtp };
    return (await checkLoudness({ files: [found.file], limits }, exec)).findings;
  };
  for (const format of formats) {
    const findings = await one(deliverable(film, format), targetLufs.film);
    // A share copy is optional, so its absence is said and judged neither way.
    const share = deliverable(film, format, true);
    used.add(share);
    const there = find(dir, share, context.maxBytes);
    const copy = there ? await one(share, targetLufs.share) : [];
    const said = copy.length > 0 ? {} : { note: `no share copy to measure (${share})` };
    out.push(...findings.map((f) => ({ ...f, ...said, format })));
    out.push(...copy.map((f) => ({ ...f, format })));
  }
  return out;
};

const fadeBoxes: Check = async (context) => {
  const { folder, formats, exec, judged: used } = context;
  const { dir, film } = folder;
  const beats = beatFilm(film);
  const starts = beats ? beatStarts(beats) : new Map<string, number>();
  const transitions: Transition[] = (beats?.beats ?? []).flatMap((b) => {
    const from = starts.get(b.id) ?? 0;
    return b.transitionIn?.kind === "device" ? [{ from, to: from + b.transitionIn.dur }] : [];
  });
  if (transitions.length === 0) return [unjudged(film.id, "no beat enters through a transition")];
  const out: Finding[] = [];
  for (const format of formats) {
    const path = deliverable(film, format);
    used.add(path);
    const found = find(dir, path, context.maxBytes);
    if (!found) out.push({ ...unjudged(path, "no deliverable of this format"), format });
    else if ("why" in found) out.push({ ...barred(path, found), format });
    else {
      const old = await stale(context, path, found.file, DELIVERABLE_AGAIN);
      if (old) {
        out.push({ ...old, format });
        continue;
      }
      const v = (await probe(found.file, exec)).video;
      const many = v && (await manyStreams(found.file, "picture", exec));
      if (many) {
        out.push({ ...failed(path, many), format });
        continue;
      }
      // A transition wholly inside intended black has no frame the check looks at.
      const dark = (t: Transition) => {
        const [a, b] = [toFrame(t.from, film.fps), toFrame(t.to, film.fps)];
        const end = Math.min(b, (v?.frames ?? 0) - 1);
        const black = (film.intendedBlack ?? []).map((s) => [
          toFrame(s.from, film.fps),
          toFrame(s.to, film.fps),
        ]);
        const inner = Array.from({ length: Math.max(0, end - a - 1) }, (_, i) => a + 1 + i);
        return (
          inner.length > 0 &&
          inner.every((f) => black.some(([p, q]) => (p as number) <= f && f < (q as number)))
        );
      };
      for (const t of transitions.filter(dark)) {
        const why = `every frame from ${t.from} s to ${t.to} s is intended black: none to judge`;
        out.push({ ...unjudged(path, why), format });
      }
      const lit = transitions.filter((t) => !dark(t));
      if (lit.length === 0) continue;
      const files = { [format]: found.file };
      out.push(...(await checkFadeBoxes({ film, files, transitions: lit }, exec)).findings);
    }
  }
  return out;
};

type Table =
  | { film: BeatFilm; table: CueTable }
  /** No table to judge by, and why. */
  | { none: Finding };

/** The cue table from `cues.json`, when it is the one the film's files give now. */
function cueTable({ folder: { dir, film, beats, words }, judged: used }: Context): Table {
  const none = (finding: Finding) => ({ none: finding });
  const cut = beatFilm(film);
  if (!cut) return none(unjudged(film.id, NO_BEATS));
  const found = readRecord(dir, CUES, CUES_MAX_BYTES);
  if (!found) return none(unjudged(CUES, "not there: no cue table to judge"));
  if ("why" in found) return none(barred(CUES, found));
  used.add(CUES);
  let stored: unknown;
  try {
    stored = JSON.parse(found.bytes.toString("utf8"));
  } catch {
    return none(failed(CUES, "is not JSON"));
  }
  const { table, issues } = buildCues({ film: cut, beats, words });
  if (issues.length > 0) {
    const why = issues.map((i) => `${i.file}${i.path}: ${i.message}`).join("; ");
    return none(failed(CUES, `the film's cues do not resolve: ${why}`));
  }
  if (!isDeepStrictEqual(stored, JSON.parse(JSON.stringify(table)))) {
    return none(unjudged(CUES, "not what the film's files give now: build the cues again"));
  }
  return { film: cut, table };
}

const sync: Check = async (context) => {
  const { folder } = context;
  const t = cueTable(context);
  if ("none" in t) return [t.none];
  const { words, beats } = folder;
  return checkSync({ film: t.film, table: t.table, words, beats }).findings;
};

const cueRange: Check = async (context) => {
  const t = cueTable(context);
  if ("none" in t) return [t.none];
  // With no cue at all, "every cue is inside the film" would pass on nothing.
  return t.table.cues.length === 0 ? [] : checkCueRange(t).findings;
};

/** The file the manifest gives each asset: the first of its latest row. */
export function assetFiles(dir: string): Map<string, string> {
  // Its reader refuses what is not a file, and reads one of any length.
  const manifest = statSync(join(dir, MANIFEST), { throwIfNoEntry: false });
  if (manifest?.isFile() && manifest.size > MANIFEST_MAX_BYTES) {
    throw new RefusalError({
      error: "validation",
      message: `${MANIFEST} is larger than ${size(MANIFEST_MAX_BYTES)}, the most a check reads`,
    });
  }
  return new Map(
    readManifest(dir).flatMap((a): [string, string][] =>
      a.files[0] ? [[a.id, a.files[0].path]] : [],
    ),
  );
}

/**
 * Every effect of every format asked for, placed as the mix places it. Its picture cue is the beat
 * cue it is timed from, else the beat cue nearest its time (within `CUE_REACH`), else none. An
 * effect that lands alike in two formats is judged once.
 */
const onsets: Check = async (context) => {
  const { folder, formats, exec, judged: used } = context;
  const t = cueTable(context);
  if ("none" in t) return [t.none];
  const { dir, beats } = folder;
  const starts = beatStarts(t.film);
  const assets = assetFiles(dir);
  const out: Finding[] = [];
  const effects: OnsetEffect[] = [];
  const seen = new Set<string>();
  const tops = new Map<string, number>();
  for (const format of formats) {
    for (const [beat, b] of Object.entries(beats)) {
      for (const sfx of b.sfx) {
        const subject = `${beat} effect "${sfx.id}"`;
        const path = assets.get(sfx.asset);
        context.assets.set(sfx.asset, path ?? null);
        if (path !== undefined) used.add(path);
        const found = path === undefined ? undefined : find(dir, path, context.maxBytes);
        const unfit = (ok: false | null, why: string) => {
          if (!seen.has(subject)) out.push({ ok, subject, message: `asset "${sfx.asset}" ${why}` });
          seen.add(subject);
        };
        if (!found || "why" in found) {
          unfit(found ? found.ok : false, found ? found.why : "has no file in the folder");
          continue;
        }
        const heard = await probe(found.file, exec);
        if (heard.duration > EFFECT_MAX_SECONDS) {
          unfit(null, `is longer than ${EFFECT_MAX_SECONDS} s, the most a check times`);
          continue;
        }
        const broken = heard.audio ? await unsound(found.file, exec) : `${path} has no sound`;
        if (broken) {
          unfit(false, broken);
          continue;
        }
        const span = { start: sfx.in ?? 0, dur: sfx.dur ?? null };
        const peak = await spanPeak(found.file, span, exec);
        const to = span.dur === null ? "its end" : `${round(span.start + span.dur)} s`;
        const played = `${path} from ${span.start} s to ${to}`;
        if (!(peak > EFFECT_FLOOR_DBFS)) {
          unfit(
            false,
            `holds no sound above ${EFFECT_FLOOR_DBFS} dBFS in the span played, ${played}: check its in and dur, or replace the file`,
          );
          continue;
        }
        const top = tops.get(found.file) ?? (await spanPeak(found.file, {}, exec));
        tops.set(found.file, top);
        if (top - peak > EFFECT_UNDER_PEAK_DB) {
          unfit(
            false,
            `is timed in what is ${(top - peak).toFixed(1)} dB under the file's own peak, ${played}, which is not its sound: check its in and dur`,
          );
          continue;
        }
        if (!(peak + sfx.gainDb > HEARD_FLOOR_DBFS)) {
          unfit(
            false,
            `cannot be heard: ${played} peaks at ${peak.toFixed(1)} dBFS and gainDb is ${sfx.gainDb}, which leaves it under ${HEARD_FLOOR_DBFS} dBFS`,
          );
          continue;
        }
        const plan: MixPlan = {
          film: { ...t.film, beats: t.film.beats.filter((r) => r.id === beat) },
          beats: { [beat]: { ...b, sfx: [sfx] } },
          table: t.table,
          assets: { [sfx.asset]: found.file },
          deliverable: "film",
          format,
          outDir: "",
        };
        const [placed] = await placeEffects(plan, exec);
        if (!placed) continue;
        const marked = "mark" in sfx.at && /^beat:[^.]+\.cue:/.test(sfx.at.mark);
        const start = starts.get(beat) ?? 0;
        const near = t.table.cues
          .filter((c) => c.kind === "cue" && c.beat === beat)
          .map((c) => ({ name: c.name, t: c.formats?.[format] ?? c.t }))
          .filter((c) => Math.abs(c.t - placed.cue) <= CUE_REACH)
          .sort((p, q) => Math.abs(p.t - placed.cue) - Math.abs(q.t - placed.cue))[0];
        const cue = marked ? placed.cue : (near?.t ?? null);
        const key = JSON.stringify([subject, placed.at, cue]);
        if (seen.has(key)) continue;
        seen.add(key);
        effects.push({
          subject: `${subject} at ${(placed.at - start).toFixed(3)} s of its beat`,
          file: placed.file,
          in: placed.in,
          dur: placed.dur,
          at: placed.at,
          cue,
          ...(marked && "mark" in sfx.at
            ? { cueFrom: sfx.at.mark }
            : near
              ? { cueFrom: `${beat} cue ${near.name}` }
              : {}),
          ...(sfx.align === "peak+1f" ? { anchor: "peak" as const } : {}),
        });
      }
    }
  }
  const r = await checkOnsets({ effects, fps: t.film.fps }, exec);
  return [...out, ...r.findings];
};

/** A voice check on the voice stem, when the film is cut from beats and the stem is there. */
function onStem(run: (film: BeatFilm, stem: string, c: Context) => Promise<CheckReport>): Check {
  return async (context) => {
    const { dir, film } = context.folder;
    const cut = beatFilm(film);
    if (!cut) return [unjudged(film.id, NO_BEATS)];
    context.judged.add(VOICE_STEM);
    const found = find(dir, VOICE_STEM, context.maxBytes);
    if (!found) return [unjudged(VOICE_STEM, "not there: no voice stem to read")];
    if ("why" in found) return [barred(VOICE_STEM, found)];
    const old = await stale(context, VOICE_STEM, found.file, "make the stem again");
    if (old) return [old];
    if (!(await probe(found.file, context.exec)).audio) {
      return [unjudged(VOICE_STEM, "has no sound: make the stem again")];
    }
    const broken = await unsound(found.file, context.exec);
    if (broken) return [failed(VOICE_STEM, broken)];
    const [long, whole] = [(await probe(found.file, context.exec)).duration, filmSeconds(cut)];
    // A stem of another length is another film's, or an old take's: its cuts are not this one's.
    if (long > 0 && Math.abs(long - whole) > 1 / cut.fps + 1e-3) {
      const message = `is ${long.toFixed(2)} s long and the film ${whole.toFixed(2)} s: make the stem again`;
      return [unjudged(VOICE_STEM, message)];
    }
    const { findings } = await run(cut, found.file, context);
    // One beat has no cut, so there was nothing to judge.
    return findings.map((f) => (f.message.startsWith("one beat:") ? { ...f, ok: null } : f));
  };
}

const continuity: Check = async ({ folder, formats, judged: used }) => {
  const { findings, files = [] } = checkContinuity(folder, { formats });
  for (const path of files) used.add(path);
  return findings;
};

const readingTime: Check = async ({ folder, formats }) =>
  checkReadingTime(folder, { formats }).findings;

const notHere =
  (why: string): Check =>
  async ({ folder }) => [unjudged(folder.film.id, why)];

/** Every kind, in the order `all` runs them. */
const CHECKS: Record<CheckKind, Check> = {
  length,
  loudness,
  joins: notHere("a film folder holds no published join table to judge the cuts against"),
  picture: notHere("a film folder holds no approved render to compare the picture with"),
  blank: onRenders((film, files, _whole, exec) => checkBlank({ film, files }, exec)),
  freeze: onRenders((film, files, _whole, exec) => checkFreeze({ film, files }, exec)),
  motion,
  floors,
  "fade-boxes": fadeBoxes,
  sync,
  "cue-range": cueRange,
  onsets,
  "voice-cuts": onStem(async (film, stem, { exec }) => {
    // Every cut of a silent stem lands in silence, and says nothing about the voice.
    if (!((await spanPeak(stem, {}, exec)) > SILENCE_DBFS)) {
      const message = `holds no sound above ${SILENCE_DBFS} dBFS, so no voice to cut: make the stem again`;
      return judged("voice-cuts", [unjudged(VOICE_STEM, message)]);
    }
    return checkVoiceCuts({ film, stem }, exec);
  }),
  "word-cuts": onStem((film, stem, { folder, exec }) =>
    checkWordCuts({ film, words: folder.words, stem }, exec),
  ),
  determinism: notHere("determinism renders the compositions, which check does not do yet"),
  continuity,
  "reading-time": readingTime,
};

export const CHECK_KINDS = Object.keys(CHECKS) as CheckKind[];

/** The kinds that judge each format by itself; a report holds one cell for each of them. */
export const FORMAT_KINDS: ReadonlySet<CheckKind> = new Set([
  "length",
  "loudness",
  "blank",
  "freeze",
  "motion",
  "floors",
  "fade-boxes",
  "onsets",
  "continuity",
  "reading-time",
]);

/** What to do when a program could not read a file. */
const remedy = (why: string) =>
  /^ff(probe|mpeg) failed/.test(why)
    ? ": the file is incomplete or damaged, so render or make it again"
    : "";

const round = (t: number) => Math.round(t * 1000) / 1000;

/**
 * Runs `kinds` over the film folder, one after the other. Subjects and messages name the film's
 * files by their path in the folder. A check that cannot read what is there fails: what it could
 * not read is never passed.
 */
export async function runChecks(
  folder: FilmFolder,
  kinds: readonly CheckKind[],
  options: CheckRunOptions = {},
  exec: Exec = localExec,
): Promise<CheckReport[]> {
  const declared = Object.keys(folder.film.formats) as FormatId[];
  const formats = options.format ? declared.filter((f) => f === options.format) : declared;
  const here = (text: string) => text.replaceAll(`${folder.dir}/`, "");
  const out: CheckReport[] = [];
  const { signal, maxBytes = FILM_MAX_BYTES } = options;
  let newest: FilmState["newest"];
  let tooLarge: string | undefined;
  try {
    newest = (options.state ?? (await filmState(folder.dir, { signal, maxBytes }))).newest;
  } catch (e) {
    if (!(e instanceof FilmTooLarge)) throw e;
    tooLarge = e.message;
  }
  // What `readFilm` read, wherever in the folder the film keeps it.
  const read = [
    "film.json",
    ...(beatFilm(folder.film)?.beats ?? []).map((b) => join(b.dir, "beat.json")),
  ];
  const voice = voiceSource(folder.film);
  if (voice) read.push(voice.words);
  for (const kind of kinds) {
    options.signal?.throwIfAborted();
    const used = new Set<string>(read);
    const assets = new Map<string, string | null>();
    const current = new Set<string>();
    let findings: Finding[];
    try {
      if (tooLarge !== undefined) findings = [unjudged(folder.film.id, tooLarge)];
      else
        findings = await CHECKS[kind]({
          folder,
          formats,
          exec,
          newest,
          judged: used,
          assets,
          accepted: options.accepted ?? (() => false),
          current,
          maxBytes,
        });
    } catch (e) {
      const why = e instanceof Error ? e.message : String(e);
      findings = unreadable(e)
        ? [unjudged((e as NodeJS.ErrnoException).path ?? kind, `cannot be read: ${why}`)]
        : [failed(kind, `the check could not run: ${why}${remedy(why)}`)];
    }
    if (findings.length === 0) findings = [unjudged(folder.film.id, "nothing here to judge")];
    // Ok only when all of it was judged: a run never reads as passed on what it could not see.
    const r = {
      ...judged(
        kind,
        findings.map((f) => ({ ...f, subject: here(f.subject), message: here(f.message) })),
      ),
      files: [...used].sort(),
      ...(assets.size > 0
        ? { assets: [...assets].sort().map(([id, path]) => ({ id, path })) }
        : {}),
      ...(current.size > 0 ? { current: [...current].sort() } : {}),
    };
    options.signal?.throwIfAborted();
    out.push(r);
    options.onReport?.(r);
  }
  return out;
}
