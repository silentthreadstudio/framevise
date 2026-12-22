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
 * A render older than any of the film's own files is not judged: it may show the film as it was.
 * One that is newer may still have been made from something else, which nothing records yet.
 */
import { lstatSync, readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import type { BeatFilm, Film, FormatId, StillSpan } from "@framevise/spec";
import { buildCues, type CueTable } from "../cues/index.ts";
import { inside } from "../film/confine.ts";
import type { FilmFolder } from "../film/read.ts";
import { readManifest } from "../manifest/index.ts";
import { type Exec, localExec } from "../media/exec.ts";
import { probe, ShortReadError, wholePicture } from "../media/measure.ts";
import { beatStarts, filmSeconds, type MixPlan, placeEffects } from "../media/mix.ts";
import { checkCueRange, checkSync } from "./cues.ts";
import { checkFadeBoxes, type Transition } from "./fades.ts";
import { checkFloors } from "./floors.ts";
import { checkOnsets, type OnsetEffect } from "./onsets.ts";
import {
  checkBlank,
  checkFreeze,
  checkLength,
  checkLoudness,
  checkMotion,
  type FormatFiles,
} from "./renders.ts";
import type { CheckKind, CheckReport, Finding } from "./report.ts";
import { checkVoiceCuts, judged } from "./voice.ts";
import { checkWordCuts } from "./words.ts";

/** Where a film keeps its deliverables. */
export const DELIVERABLES_DIR = "film/renders";
/** Where a film keeps its voice stem. */
export const VOICE_STEM = "sound/stems/voice.wav";
const CUES = "cues.json";
/** How far (s) from an effect's time a picture cue may sit and be its cue: 1.5 frames at 30 fps. */
const CUE_REACH = 0.05;

export interface RunOptions {
  /** One of the film's formats; all of them when absent. */
  format?: FormatId;
  /** Hears of each kind finished. */
  onReport?: (report: CheckReport) => void;
  /** Stops the run between kinds; its programs stop by the signal they run under. */
  signal?: AbortSignal;
}

interface Context {
  folder: FilmFolder;
  formats: FormatId[];
  exec: Exec;
  /** The newest of the files the film is made from. */
  newest: { path: string; mtimeMs: number } | undefined;
  /** The paths of the files the kind running has judged. */
  judged: Set<string>;
}

type Check = (context: Context) => Promise<Finding[]>;

const unjudged = (subject: string, message: string): Finding => ({ ok: null, subject, message });
const failed = (subject: string, message: string): Finding => ({ ok: false, subject, message });

/** The film when it is cut from beats, which gives it a length and beat boundaries. */
const beatFilm = (film: Film): BeatFilm | undefined => ("beats" in film ? film : undefined);
const NO_BEATS = "the film has no beats";

/**
 * A file of the film: its path when it is a regular file inside the folder, `why` when something
 * is there that no check may read, undefined when nothing is.
 */
function find(dir: string, path: string): { file: string } | { why: string } | undefined {
  const file = join(dir, path);
  try {
    lstatSync(file);
  } catch {
    return undefined;
  }
  try {
    const real = realpathSync(file);
    if (!inside(realpathSync(dir), real)) return { why: "resolves outside the film folder" };
    return statSync(real).isFile() ? { file } : { why: "is not a file" };
  } catch {
    return { why: "is a link that leads nowhere" };
  }
}

/** What of a film folder is no part of the film: reports, decisions and working files. */
const NOT_THE_FILM = new Set(["critique", "decisions", "notes", "styleframes", "node_modules"]);
/** What is made from the film's files, so never what a render is made from. */
const MADE = new Set([CUES, "manifest.jsonl", VOICE_STEM]);

/** A file as it stands on disk. */
export interface FileState {
  size: number;
  mtimeMs: number;
  ino: number;
}

/** Every file of the film folder but its reports, decisions and dot folders, by its path. */
export function filmFiles(dir: string): Map<string, FileState> {
  const out = new Map<string, FileState>();
  const walk = (at: string) => {
    for (const entry of readdirSync(join(dir, at), { withFileTypes: true })) {
      const path = at === "" ? entry.name : `${at}/${entry.name}`;
      if (entry.name.startsWith(".") || (at === "" && NOT_THE_FILM.has(entry.name))) continue;
      if (entry.isDirectory()) walk(path);
      else {
        try {
          const { size, mtimeMs, ino } = statSync(join(dir, path));
          out.set(path, { size, mtimeMs, ino });
        } catch {
          // A link that leads nowhere is no file to compare.
        }
      }
    }
  };
  walk("");
  return out;
}

function newestInput(dir: string): Context["newest"] {
  let newest: Context["newest"];
  for (const [path, { mtimeMs }] of filmFiles(dir)) {
    if (MADE.has(path) || path.split("/").includes("renders")) continue;
    if (!newest || mtimeMs > newest.mtimeMs) newest = { path, mtimeMs };
  }
  return newest;
}

/**
 * The finding on a render that is not older than the film's files: none. An older one is not
 * judged, naming the file that is newer and how to make the render again.
 */
function stale(context: Context, path: string, file: string, again: string): Finding | undefined {
  const { newest } = context;
  if (!newest || statSync(file).mtimeMs >= newest.mtimeMs) return undefined;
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
      if ("why" in found) return [{ ...failed(path, found.why), format }];
      const old = stale(context, path, found.file, again);
      if (old) return [{ ...old, format }];
      used.add(path);
      return onPicture(run, own, format, found.file, whole, exec);
    };
    for (const format of formats) {
      const path = deliverable(film, format);
      const whole = find(dir, path);
      if (whole) {
        out.push(...(await one(film, format, path, whole, true, DELIVERABLE_AGAIN)));
        continue;
      }
      const beats = beatFilm(film);
      const starts = beats ? beatStarts(beats) : new Map<string, number>();
      let rendered = 0;
      for (const ref of beats?.beats ?? []) {
        const rel = join(ref.dir, "renders", `${ref.id}-${format}.mp4`);
        const found = find(dir, rel);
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
    const found = find(dir, path);
    if (!found) return [unjudged(path, "no deliverable of this format")];
    if ("why" in found) return [failed(path, found.why)];
    const old = stale(context, path, found.file, DELIVERABLE_AGAIN);
    if (old) return [old];
    used.add(path);
    if (!(await probe(found.file, exec)).audio) {
      return [unjudged(found.file, "has no sound to measure")];
    }
    const limits = { target, maxDbtp };
    return (await checkLoudness({ files: [found.file], limits }, exec)).findings;
  };
  for (const format of formats) {
    const findings = await one(deliverable(film, format), targetLufs.film);
    // A share copy is optional, so its absence is said and judged neither way.
    const share = deliverable(film, format, true);
    const copy = find(dir, share) ? await one(share, targetLufs.share) : [];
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
    const found = find(dir, path);
    if (!found) out.push({ ...unjudged(path, "no deliverable of this format"), format });
    else if ("why" in found) out.push({ ...failed(path, found.why), format });
    else {
      const old = stale(context, path, found.file, DELIVERABLE_AGAIN);
      if (old) {
        out.push({ ...old, format });
        continue;
      }
      used.add(path);
      const files = { [format]: found.file };
      out.push(...(await checkFadeBoxes({ film, files, transitions }, exec)).findings);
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
  const found = find(dir, CUES);
  if (!found) return none(unjudged(CUES, "not there: no cue table to judge"));
  if ("why" in found) return none(failed(CUES, found.why));
  used.add(CUES);
  for (const ref of cut.beats) used.add(join(ref.dir, "beat.json"));
  let stored: unknown;
  try {
    stored = JSON.parse(readFileSync(found.file, "utf8"));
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
  const assets: MixPlan["assets"] = Object.fromEntries(
    readManifest(dir).flatMap((a) => (a.files[0] ? [[a.id, a.files[0].path]] : [])),
  );
  const out: Finding[] = [];
  const effects: OnsetEffect[] = [];
  const seen = new Set<string>();
  for (const format of formats) {
    for (const [beat, b] of Object.entries(beats)) {
      for (const sfx of b.sfx) {
        const subject = `${beat} effect "${sfx.id}"`;
        const path = assets[sfx.asset];
        const found = path === undefined ? undefined : find(dir, path);
        if (!found || "why" in found) {
          const why = found ? found.why : "has no file in the folder";
          if (!seen.has(subject)) out.push(failed(subject, `asset "${sfx.asset}" ${why}`));
          seen.add(subject);
          continue;
        }
        used.add(path as string);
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
    const found = find(dir, VOICE_STEM);
    if (!found) return [unjudged(VOICE_STEM, "not there: no voice stem to read")];
    if ("why" in found) return [failed(VOICE_STEM, found.why)];
    context.judged.add(VOICE_STEM);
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
  "voice-cuts": onStem((film, stem, { exec }) => checkVoiceCuts({ film, stem }, exec)),
  "word-cuts": onStem((film, stem, { folder, exec }) =>
    checkWordCuts({ film, words: folder.words, stem }, exec),
  ),
  determinism: notHere("determinism renders the compositions, which check does not do yet"),
};

export const CHECK_KINDS = Object.keys(CHECKS) as CheckKind[];

/**
 * Runs `kinds` over the film folder, one after the other. Subjects and messages name the film's
 * files by their path in the folder. A check that cannot read what is there fails: what it could
 * not read is never passed.
 */
export async function runChecks(
  folder: FilmFolder,
  kinds: readonly CheckKind[],
  options: RunOptions = {},
  exec: Exec = localExec,
): Promise<CheckReport[]> {
  const declared = Object.keys(folder.film.formats) as FormatId[];
  const formats = options.format ? declared.filter((f) => f === options.format) : declared;
  const here = (text: string) => text.replaceAll(`${folder.dir}/`, "");
  const out: CheckReport[] = [];
  const newest = newestInput(folder.dir);
  for (const kind of kinds) {
    options.signal?.throwIfAborted();
    const used = new Set<string>(["film.json"]);
    let findings: Finding[];
    try {
      findings = await CHECKS[kind]({ folder, formats, exec, newest, judged: used });
    } catch (e) {
      findings = [failed(kind, `the check could not run: ${e instanceof Error ? e.message : e}`)];
    }
    if (findings.length === 0) findings = [unjudged(folder.film.id, "nothing here to judge")];
    // Ok only when all of it was judged: a run never reads as passed on what it could not see.
    const r = {
      ...judged(
        kind,
        findings.map((f) => ({ ...f, subject: here(f.subject), message: here(f.message) })),
      ),
      files: [...used].sort(),
    };
    options.signal?.throwIfAborted();
    out.push(r);
    options.onReport?.(r);
  }
  return out;
}
