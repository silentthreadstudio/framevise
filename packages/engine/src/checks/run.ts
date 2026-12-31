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
 * - `.fv/sound/<video>/voice.wav`: the voice part that is in a video (`media/sound.ts`), or, where
 *   no video has a kept part, `sound/stems/voice.wav`, the voice stem of an imported film.
 *
 * Loudness is read on deliverables only (D68). Joins and picture compare against a published table
 * and an approved render, which a film folder does not hold, and determinism renders compositions:
 * none of the three is judged here.
 *
 * What a film does not have does not apply, said in one line and passed: no voice, no trigger, no
 * effect, or a silence the film's own files plan. What could not be judged is never passed.
 *
 * A render or stem is judged by the record of what it was made from (`origin`), never by its
 * times: one made from an older picture, or in a new film not made by framevise, is not judged, nor
 * is the sound of a video that does not hold what the film's files give now.
 * Sound that ffmpeg cannot decode without an error fails the check that reads it. A file that may
 * not be read is not judged. What a check reads in `manifest.jsonl` is listed in its report.
 * A file is read only as the film reader reads one (`find`): a regular file inside the folder, with
 * no other hard link. One larger than its limit is not judged, and nothing of a film too large to
 * read (`FilmTooLarge`).
 */
import { createHash } from "node:crypto";
import { accessSync, closeSync, constants, lstatSync, realpathSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { isDeepStrictEqual } from "node:util";
import {
  type BeatFilm,
  beatPlays,
  type Film,
  type FormatId,
  filmSources,
  type StillSpan,
  voiceSource,
} from "@framevise/spec";
import { fileFault, readAtMost } from "../client/registry.ts";
import { buildCues, type CueTable, takeSoundCues, toFrame } from "../cues/index.ts";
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
import type { Origin, SoundOrigin } from "../film/made.ts";
import { drawnPart, parts, sources } from "../film/picture.ts";
import { type FilmFolder, measureTakes, readFilm } from "../film/read.ts";
import { type PageCopies, type PageFrame, pageCopiesOf } from "../jobs/page-copies.ts";
import { type FilmBorder, filmBorder } from "../jobs/page-copy.ts";
import { MANIFEST, readManifest } from "../manifest/index.ts";
import { type Exec, localExec, run as runProgram } from "../media/exec.ts";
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
  loudness as measureLoudness,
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
import { sounds } from "../media/sound.ts";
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
  AREA_WARN_SHARE,
  checkReadingTime,
  type PlacedArea,
  placedAreas,
  READING_MARGIN_SECONDS,
  READING_TIGHT_SHARE,
  READING_WORDS_PER_SECOND,
} from "./reading.ts";
import {
  CEILING_TOLERANCE,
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
  REST_WARN_SECONDS,
  SILENT_LUFS,
  STILL_MEASURE,
  TOO_QUIET,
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
 * The quietest span an approved film plays peaks at -36 dBFS, and a silent or cut file at -80 or
 * less.
 */
export const EFFECT_FLOOR_DBFS = -60;
/**
 * How far under its own file's peak an effect's played span may peak, dB: further, and what it
 * plays is the hiss before or after the sound. Of the 223 effects of an approved film, the furthest
 * under is 29.1 (a key click played for 83 ms); hiss at -56 dBFS after a -18 dBFS hit is 38 under.
 */
export const EFFECT_UNDER_PEAK_DB = 34;
/**
 * The same span once its `gainDb` is applied: under it nobody hears the effect. An approved film's
 * quietest effect as mixed peaks at -55 dBFS.
 */
export const HEARD_FLOOR_DBFS = -80;
/** The most of `cues.json` that is read. That of a film of 88 s holds 151 kB. */
export const CUES_MAX_BYTES = 4 * 2 ** 20;
/** The most of the manifest that is read, some 30 000 rows. */
export const MANIFEST_MAX_BYTES = 16 * 2 ** 20;
/**
 * The longest effect file that is timed: its samples are decoded into memory and read through at
 * once, which holds the engine.
 */
export const EFFECT_MAX_SECONDS = 600;
/**
 * The hash of `capitals.ts` and `floors.ts`, whose limits are their own: a change to them changes
 * `CHECKS_VERSION` through it. `run.test.ts` holds it to the two files.
 */
export const FLOORS_SOURCE = "aeb513643e0e1412";

/** Raise it when a check comes to judge another way under the same limits. */
const RULES = 16;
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
      [REST_WARN_SECONDS, AREA_WARN_SHARE],
      [MOTION_CHANGE, MOTION_FLOOR, MOTION_SHARE, MOTION_RATE, MOTION_SIDE, BLANK_TOLERANCE],
      [LOUDNESS_TOLERANCE, SYNC_FRAMES, CUE_REACH, ONSET_FRAMES, ONSET_TARGET, ONSET_LEVEL],
      [CEILING_TOLERANCE],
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
   * What the record says of the render or stem at a path of the film; every one is judged when
   * absent.
   */
  origin?: (path: string) => Promise<Origin>;
  /** The folder as it was just read; read here, to hold the film to its limit, when absent. */
  state?: FilmState;
  /** The most any one judged file may hold; `FILM_MAX_BYTES` when absent. */
  maxBytes?: number | undefined;
}

interface Context {
  folder: FilmFolder;
  /** The film folder as it was when the run began. */
  border: FilmBorder;
  formats: FormatId[];
  exec: Exec;
  /** The paths of the files the kind running has judged. */
  judged: Set<string>;
  /** The file the manifest gave each asset the kind running looked up; null: none. */
  assets: Map<string, string | null>;
  origin: (path: string) => Promise<Origin>;
  maxBytes: number;
  /** What the record says beside the renders the kind running judged. */
  notes: Set<string>;
  /** Whether there is a record, so a render it says nothing against is one framevise drew. */
  recorded: boolean;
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
 * The finding on a render the record does not let be judged, naming how to make it again; none on
 * one it does, whose note is kept.
 */
async function stale(context: Context, path: string): Promise<Finding | undefined> {
  const origin = await context.origin(path);
  if ("unjudged" in origin) return unjudged(path, origin.unjudged);
  if (origin.note) context.notes.add(origin.note);
  return undefined;
}

const deliverable = (film: Film, format: FormatId, share = false) =>
  `${DELIVERABLES_DIR}/${film.id}-${format}${share ? "-share" : ""}.mp4`;

/** A finding on what the film does not have: it does not apply, and holds nothing back. */
const absent = (film: Film, why: string): Finding => ({
  ok: true,
  subject: film.id,
  message: `does not apply: ${why}`,
});

/** What the record says of the sound of the video at `path`; nothing without a record. */
async function soundOrigin(context: Context, path: string): Promise<SoundOrigin> {
  const origin = await context.origin(path);
  return origin.sound ? origin.sound() : {};
}

/** Keeps what a judging of sound rests on, so its cell stops counting when that changes. */
function heard(context: Context, sound: SoundOrigin): void {
  if ("unjudged" in sound) return;
  for (const file of sound.files ?? []) context.judged.add(file);
  for (const { id, path } of sound.assets ?? []) context.assets.set(id, path);
}

/** Why the sound of a video stops before its picture ends, when it does. */
async function endsEarly(file: string, exec: Exec): Promise<string | undefined> {
  const video = (await probe(file, exec)).video;
  if (!video) return undefined;
  const { lines } = await runProgram(exec, [
    ...["ffprobe", "-v", "error", "-select_streams", "a:0"],
    ...["-show_entries", "stream=duration", "-of", "csv=p=0", file],
  ]);
  const sound = Number(lines[0]);
  const picture = video.frames / video.fps;
  // A frame of rounding, and no less than one block of the sound's codec.
  if (!(sound < picture - Math.max(1 / video.fps, 0.05))) return undefined;
  return `the sound stops at ${sound.toFixed(2)} s and the picture at ${picture.toFixed(2)} s`;
}

/** A check of rendered files: the film as those files hold it, and one file per format. */
type FileCheck = (
  film: Film,
  files: FormatFiles,
  whole: boolean,
  exec: Exec,
  context: Context,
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
  context: Context,
): Promise<Finding[]> {
  const { exec } = context;
  if (!(await probe(file, exec)).video) return [{ ...failed(file, "has no picture"), format }];
  const many = await manyStreams(file, "picture", exec);
  if (many) return [{ ...failed(file, many), format }];
  try {
    await wholePicture(file, exec);
  } catch (e) {
    if (!(e instanceof ShortReadError)) throw e;
    return [{ ...failed(file, e.message), format }];
  }
  return findingsOf(await run(film, { [format]: file }, whole, exec, context));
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
    const { folder, formats, judged: used } = context;
    const { dir, film } = folder;
    const out: Finding[] = [];
    /** One render: not there to read, older than the film, or judged. */
    const one = async (
      own: Film,
      format: FormatId,
      path: string,
      found: NonNullable<ReturnType<typeof find>>,
      whole: boolean,
    ) => {
      if ("why" in found) return [{ ...barred(path, found), format }];
      const old = await stale(context, path);
      if (old) return [{ ...old, format }];
      return onPicture(run, own, format, found.file, whole, context);
    };
    for (const format of formats) {
      const path = deliverable(film, format);
      used.add(path);
      const whole = find(dir, path, context.maxBytes);
      if (whole) {
        out.push(...(await one(film, format, path, whole, true)));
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
        out.push(...(await one(own, format, rel, found, false)));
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

/**
 * The pages the frames of a render are drawn from, when the record says framevise drew it from the
 * film as it is. A finished file it did not make has none, and its pixels judge alone.
 */
async function pagesOf(
  context: Context,
  film: Film,
  format: FormatId,
  file: string,
): Promise<PageCopies | undefined> {
  if (!context.recorded) return undefined;
  const { dir, film: whole } = context.folder;
  const origin = await context.origin(relative(dir, file));
  if ("unjudged" in origin || origin.note) return undefined;
  const at = (frame: number): PageFrame | { why: string } => {
    try {
      // The frame's beat or window, by the number the film gives the frame.
      const shown = parts(film).find(
        (p) => p.offset + p.first <= frame && frame < p.offset + p.first + p.count,
      );
      // Its place is the whole film's, also where the file shows that one beat alone.
      const listed = parts(whole).find((p) => p.id === shown?.id);
      if (!shown || !listed) return { why: "no beat of the film holds this frame" };
      const part = drawnPart(dir, whole, listed);
      const many = Object.keys(film.formats).length > 1;
      const { id: name, ofFilm } = part;
      const scene = { name, ...(many && { format }), ...(ofFilm && { ofFilm }) };
      const page = part.first + frame - shown.offset - shown.first;
      return { film: context.border, ...sources(dir, part, format), frame: page, scene };
    } catch (e) {
      return { why: e instanceof Error ? e.message : String(e) };
    }
  };
  return pageCopiesOf(film, format, at);
}

/** Floors reads a frame a second from half a second in: a shorter file has none to read. */
const textFloors: Check = onRenders(async (film, files, whole, exec, context) => {
  const out: Finding[] = [];
  for (const [format, file] of Object.entries(files) as [FormatId, string][]) {
    const v = (await probe(file, exec)).video;
    if (v && v.frames <= Math.floor(Math.round(v.fps) / 2)) {
      out.push({ ...unjudged(file, "too short for a frame to be read"), format });
    } else {
      const page = await pagesOf(context, film, format, file);
      const pages = page ? { pages: { [format]: page } } : {};
      const areas = { [format]: areasIn(context.folder, film, format, whole) };
      const input = { film, files: { [format]: file }, areas, ...pages };
      const { findings } = await checkFloors(input, exec);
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

/**
 * The areas in frames of a render: the deliverable's are the film's, and one beat's render holds
 * its own beat's, from its own start.
 */
function areasIn(folder: FilmFolder, film: Film, format: FormatId, whole: boolean): PlacedArea[] {
  const { areas } = placedAreas(folder, format);
  if (whole) return areas;
  const [ref] = beatFilm(film)?.beats ?? [];
  const full = beatFilm(folder.film);
  if (!ref || !full) return [];
  const start = toFrame(beatStarts(full).get(ref.id) ?? 0, film.fps);
  return areas
    .filter((a) => a.beat === ref.id)
    .map((a) => ({ ...a, from: a.from - start, to: a.to - start }));
}

/** The floors on each render, then what holds for the areas of the whole film. */
const floors: Check = async (context) => [
  ...(await textFloors(context)),
  ...context.formats.flatMap((format) => placedAreas(context.folder, format).said),
];

/** Each format's deliverable and share copy against its own target from `film.json`. */
const loudness: Check = async (context) => {
  const { folder, formats, exec, judged: used } = context;
  const { dir, film } = folder;
  const planned = sounds(folder);
  const clicksOnly = planned && !sounds({ film, beats: {} });
  const { targetLufs, maxDbtp } = film.sound.mix;
  const out: Finding[] = [];
  const one = async (path: string, target: number): Promise<Finding[]> => {
    used.add(path);
    const found = find(dir, path, context.maxBytes);
    if (!found) return [unjudged(path, "no deliverable of this format")];
    if ("why" in found) return [barred(path, found)];
    const sound = await soundOrigin(context, path);
    heard(context, sound);
    if ("unjudged" in sound) return [unjudged(path, sound.unjudged)];
    const old = await stale(context, path);
    if (old) return [old];
    if (!(await probe(found.file, exec)).audio) {
      return [unjudged(found.file, "has no sound to measure")];
    }
    const broken = await unsound(found.file, exec);
    if (broken) return [failed(found.file, broken)];
    const early = await endsEarly(found.file, exec);
    if (early) return [failed(found.file, early)];
    const limits = { target, maxDbtp };
    const [measured] = (await checkLoudness({ files: [found.file], limits, clicksOnly }, exec))
      .findings;
    if (!measured || measured.ok) return measured ? [measured] : [];
    const { lufs } = await measureLoudness(found.file, exec);
    if (lufs > SILENT_LUFS) return [measured];
    if (!planned) {
      return [{ ...measured, ok: true, message: "the film has no sound by plan: it is silent" }];
    }
    const message = `holds no sound and the film has some: run framevise mix, then framevise assemble, and if it stays so, ${TOO_QUIET}`;
    return [failed(found.file, message)];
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
      const old = await stale(context, path);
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
function cueTable({ folder: { dir, film, beats, words, takes }, judged: used }: Context): Table {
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
  const { table, issues } = buildCues({ film: cut, beats, words, takes });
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
  const cut = beatFilm(folder.film);
  if (cut) {
    if (!voiceSource(cut)) return [absent(cut, "the film has no voice")];
    if (cut.beats.every((b) => Object.keys(folder.beats[b.id]?.triggers ?? {}).length === 0)) {
      return [absent(cut, "the film has no trigger to hold to a word")];
    }
  }
  const t = cueTable(context);
  if ("none" in t) return [t.none];
  const { words, beats } = folder;
  return checkSync({ film: t.film, table: t.table, words, beats }).findings;
};

const cueRange: Check = async (context) => {
  const { film, beats } = context.folder;
  const timed = (b: { id: string }) => {
    const beat = beats[b.id];
    return (
      beat !== undefined &&
      Object.keys(beat.triggers).length + Object.keys(beat.cues).length + beat.sfx.length > 0
    );
  };
  if (beatFilm(film) && !beatFilm(film)?.beats.some(timed)) {
    return [absent(film, "the film has no cue")];
  }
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
  const cut = beatFilm(folder.film);
  if (cut?.beats.every((b) => (folder.beats[b.id]?.sfx.length ?? 0) === 0)) {
    const keys = takeSoundCues(cut, folder.beats, folder.takes ?? {}).length;
    if (keys === 0) return [absent(cut, "the film has no effect")];
    const said = `${keys} key sound${keys === 1 ? "" : "s"} and no effect`;
    return [unjudged(cut.id, `the film has ${said}: this check does not judge key sounds`)];
  }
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

type VoiceRun = (film: BeatFilm, voice: string, c: Context) => Promise<CheckReport>;

/** A voice check on one voice part or stem, at `path` of the film. */
async function onVoiceFile(
  context: Context,
  cut: BeatFilm,
  path: string,
  run: VoiceRun,
  remedy: string,
): Promise<Finding[]> {
  context.judged.add(path);
  const found = find(context.folder.dir, path, context.maxBytes);
  if (!found) return [unjudged(path, `not there: ${remedy}`)];
  if ("why" in found) return [barred(path, found)];
  if (!(await probe(found.file, context.exec)).audio) {
    return [unjudged(path, `has no sound: ${remedy}`)];
  }
  const broken = await unsound(found.file, context.exec);
  if (broken) return [failed(path, broken)];
  const [long, whole] = [(await probe(found.file, context.exec)).duration, filmSeconds(cut)];
  // One of another length is another film's, or an old take's: its cuts are not this one's.
  if (long > 0 && Math.abs(long - whole) > 1 / cut.fps + 1e-3) {
    const message = `is ${long.toFixed(2)} s long and the film ${whole.toFixed(2)} s: ${remedy}`;
    return [unjudged(path, message)];
  }
  const { findings } = await run(cut, found.file, context);
  // One beat has no cut, so there was nothing to judge.
  return findings.map((f) => (f.message.startsWith("one beat:") ? { ...f, ok: null } : f));
}

/** `check`, and a line for each voice whose take's length is not known: where it ends is unjudged. */
function andUnjudgedEnds(check: Check): Check {
  return async (context) => {
    const findings = await check(context);
    const { dir, unmeasured } = context.folder;
    if (!unmeasured?.length) return findings;
    await measureTakes(dir);
    const still = (readFilm(dir).unmeasured ?? []).map(({ source, why }) =>
      unjudged(source, `its length could not be read, so its end is not checked (${why})`),
    );
    return [...findings, ...still];
  };
}

/**
 * A voice check on the voice part of each format's video, and, where no video has a kept part, on
 * the voice stem. A video whose sound is not the film's is said, and nothing stands in for it.
 */
function onVoice(run: VoiceRun): Check {
  return async (context) => {
    const { dir, film } = context.folder;
    const cut = beatFilm(film);
    if (!cut) return [unjudged(film.id, NO_BEATS)];
    const voices = filmSources(film).flatMap((s) => (s.kind === "voice" ? [s.id] : []));
    if (!cut.beats.some((b) => beatPlays(b).some((p) => voices.includes(p.source)))) {
      return [absent(film, "no voice")];
    }
    const out: Finding[] = [];
    /** Parts judged already, by their bytes: the formats' are often the same. */
    const seen = new Set<string>();
    for (const format of context.formats) {
      const path = deliverable(film, format);
      if (!find(dir, path, context.maxBytes)) continue;
      context.judged.add(path);
      const sound = await soundOrigin(context, path);
      if ("unjudged" in sound) {
        out.push({ ...unjudged(path, sound.unjudged), format });
        continue;
      }
      if (!sound.voice || seen.has(sound.voice.sha256)) {
        heard(context, sound);
        continue;
      }
      const old = await stale(context, path);
      if (old) {
        out.push({ ...old, format });
        continue;
      }
      seen.add(sound.voice.sha256);
      heard(context, sound);
      const remedy = "run framevise mix, then framevise assemble";
      out.push(...(await onVoiceFile(context, cut, sound.voice.path, run, remedy)));
    }
    if (out.length > 0) return out;
    if (!find(dir, VOICE_STEM, context.maxBytes)) {
      context.judged.add(VOICE_STEM);
      const message = "not there: no voice to read; run framevise mix, then framevise assemble";
      return [unjudged(VOICE_STEM, message)];
    }
    const old = await stale(context, VOICE_STEM);
    if (old) return [old];
    return onVoiceFile(context, cut, VOICE_STEM, run, "make the stem again");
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
  "voice-cuts": onVoice(async (film, stem, { exec }) => {
    // Every cut of a silent stem lands in silence, and says nothing about the voice.
    if (!((await spanPeak(stem, {}, exec)) > SILENCE_DBFS)) {
      const message = `holds no sound above ${SILENCE_DBFS} dBFS, so no voice to cut: make the stem again`;
      return judged("voice-cuts", [unjudged(stem, message)]);
    }
    return checkVoiceCuts({ film, stem }, exec);
  }),
  "word-cuts": andUnjudgedEnds(
    onVoice((film, stem, { folder, exec }) =>
      checkWordCuts({ film, words: folder.words, stem }, exec),
    ),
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
  // Which folder the film is, before anything of it is drawn.
  const border = filmBorder(folder.dir);
  let tooLarge: string | undefined;
  try {
    if (!options.state) await filmState(folder.dir, { signal, maxBytes });
  } catch (e) {
    if (!(e instanceof FilmTooLarge)) throw e;
    tooLarge = e.message;
  }
  // What `readFilm` read, wherever in the folder the film keeps it.
  const read = [
    "film.json",
    ...(beatFilm(folder.film)?.beats ?? []).map((b) => join(b.dir, "beat.json")),
  ];
  for (const source of filmSources(folder.film)) {
    if (source.kind === "voice") read.push(source.words);
    else read.push(...(folder.takes?.[source.id]?.files ?? []));
  }
  for (const kind of kinds) {
    options.signal?.throwIfAborted();
    const used = new Set<string>(read);
    const assets = new Map<string, string | null>();
    const notes = new Set<string>();
    let findings: Finding[];
    try {
      if (tooLarge !== undefined) findings = [unjudged(folder.film.id, tooLarge)];
      else
        findings = await CHECKS[kind]({
          folder,
          border,
          formats,
          exec,
          judged: used,
          assets,
          origin: options.origin ?? (async () => ({})),
          notes,
          recorded: options.origin !== undefined,
          maxBytes,
        });
    } catch (e) {
      const why = e instanceof Error ? e.message : String(e);
      findings = unreadable(e)
        ? [unjudged((e as NodeJS.ErrnoException).path ?? kind, `cannot be read: ${why}`)]
        : [failed(kind, `the check could not run: ${why}${remedy(why)}`)];
    }
    if (findings.length === 0) findings = [unjudged(folder.film.id, "nothing here to judge")];
    if (notes.size > 0) {
      const note = [...notes].sort().join("; ");
      findings = findings.map((f) => (f.ok === null ? f : { ...f, note: f.note ?? note }));
    }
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
    };
    options.signal?.throwIfAborted();
    out.push(r);
    options.onReport?.(r);
  }
  return out;
}
