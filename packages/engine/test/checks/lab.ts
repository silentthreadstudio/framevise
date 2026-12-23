/**
 * The hash map film as the checks see it, read from the private lab at test time. Nothing is
 * copied from it: the beat, voice, trigger and join tables come from the approved edit list
 * (`film/edl.md`), the words from `narration/E-words.json`, the effects from each beat's
 * `sfx.json`, the voice stem from the take `narration/E-local.mp3`. The lab suites skip unless
 * FV_HASHMAP_LAB points at its `projects/hashmap` folder.
 *
 * The tests that judge rendered files read them from the lab, or from the folder
 * FV_HASHMAP_MASTERS names: `renders/hashmap-<format>.mp4` and `-share.mp4` (the masters and their
 * share copies), `beats/<beat>-<format>.mp4` (each beat's render) and `joins.json` (the masters'
 * own joins, read by `hashmap-ac5.test.ts`). A test skips, saying why,
 * when one of its files is missing or not at the film's size.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import type { Beat, BeatFilm, BeatRef, Format, FormatId } from "@framevise/spec";
import type { OnsetEffect } from "../../src/checks/onsets.ts";
import type { PublishedJoin } from "../../src/checks/renders.ts";
import type { CheckReport } from "../../src/checks/report.ts";
import { buildCues, type CueTable, parseWords, type Word } from "../../src/cues/index.ts";
import { readFilm } from "../../src/film/index.ts";
import { type SynthRecipe, synthesize, wav } from "../../src/media/synth.ts";
import { beat, film } from "../cues/film.ts";
import { decode } from "../helpers/decode.ts";
import { placedStem } from "../media/fixtures.ts";

export { decode };

export const LAB = process.env.FV_HASHMAP_LAB ?? "";
const EDL = join(LAB, "film", "edl.md");
const WORDS = join(LAB, "narration", "E-words.json");
/** The voice take the beats slice (`narration/E-local.mp3`, the final free local take). */
const TAKE = join(LAB, "narration", "E-local.mp3");
export const present = LAB !== "" && existsSync(EDL) && existsSync(WORDS);
export const skip = present
  ? false
  : "set FV_HASHMAP_LAB to the lab's projects/hashmap folder to run the hash map checks";

/** What an import's temp folder is called, before the pid of the test process that made it. */
const PREFIX = "fv-hashmap-film-";
/** A folder naming no process (made before the pid was in the name) is stale at this age. */
const UNNAMED_STALE_MS = 24 * 60 * 60 * 1000;
/** The most an import may take: it blocks the test process, so no test deadline can end it. */
const IMPORT_MS = 300_000;
const IMPORTER = new URL("../../src/film/index.ts", import.meta.url).href;

/** Whether a process has this pid; one this user may not signal (EPERM) still runs. */
function running(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as { code?: string }).code !== "ESRCH";
  }
}

/**
 * Removes the import folders a killed test process left behind. A folder is stale when the process
 * its name gives is gone; while it runs the folder is left alone, whatever its age (a reused pid
 * only keeps a folder longer). A folder naming no process goes only once a day old, far longer
 * than a test run.
 */
function sweep(): void {
  for (const name of readdirSync(tmpdir())) {
    if (!name.startsWith(PREFIX)) continue;
    const path = join(tmpdir(), name);
    try {
      const pid = /^(\d+)-/.exec(name.slice(PREFIX.length))?.[1];
      const stale = pid
        ? !running(Number(pid))
        : Date.now() - statSync(path).mtimeMs > UNNAMED_STALE_MS;
      if (stale) rmSync(path, { recursive: true, force: true });
    } catch {
      // Another sweep took it, or an orphaned import still writes into it: the next one tries again.
    }
  }
}

let once: { dir: string } | { failed: Error } | undefined;

/**
 * The lab imported into a temp folder, as `framevise import` writes it: on the first call, once
 * per process, and a failure is thrown again by every later call. The import is async and
 * `hashmap()` is not, so it runs in a child process. The folder is removed when this process ends,
 * or by a later import's `sweep` if it was killed. `importer` is the module whose `importHashmap`
 * does the work; only the tests of this function pass another.
 * The import's time comes out of the timeout of the test that calls first.
 */
export function imported(importer = IMPORTER): string {
  once ??= runImport(importer);
  if ("failed" in once) throw once.failed;
  return once.dir;
}

function runImport(importer: string): { dir: string } | { failed: Error } {
  sweep();
  const root = mkdtempSync(join(tmpdir(), `${PREFIX}${process.pid}-`));
  const remove = () => rmSync(root, { recursive: true, force: true });
  process.once("exit", remove);
  const dir = join(root, "hashmap");
  const folders = JSON.stringify({ from: LAB, to: dir });
  // A child whose runner was killed stops itself: still writing, it would remake the folder a
  // later import had swept, and the runner's time limit on it died with the runner.
  const code = `
    const orphaned = () => process.ppid !== ${process.pid} && process.exit(1);
    orphaned();
    setInterval(orphaned, 20).unref();
    import(${JSON.stringify(importer)}).then((m) => m.importHashmap(${folders}));
  `;
  const child = spawnSync(process.execPath, ["-e", code], {
    encoding: "utf8",
    timeout: IMPORT_MS,
    killSignal: "SIGKILL",
  });
  if (child.status === 0) return { dir };
  remove();
  const how = child.error?.message ?? child.signal ?? `exit ${child.status}`;
  return { failed: new Error(`importing the lab failed (${how}): ${child.stderr?.trim()}`) };
}

/** The formats the lab made. */
export type LabFormat = Extract<FormatId, "16x9" | "9x16" | "1x1">;

export const FORMATS: LabFormat[] = ["16x9", "9x16", "1x1"];

/** The film's picture size in each format. */
const SIZES: Record<LabFormat, { w: number; h: number }> = {
  "16x9": { w: 1920, h: 1080 },
  "9x16": { w: 1080, h: 1920 },
  "1x1": { w: 1080, h: 1080 },
};

/** A folder of rendered files at the film's size, read in place of the lab's own. */
const MASTERS = process.env.FV_HASHMAP_MASTERS ?? "";

/** A rendered file the tests read, and the format whose size it must have. */
export interface Rendered {
  path: string;
  format: LabFormat;
}

/** The master of a format, and its share copy. */
export const master = (f: FormatId, share = false) => {
  const name = `hashmap-${f}${share ? "-share" : ""}.mp4`;
  return MASTERS ? join(MASTERS, "renders", name) : join(LAB, "film", "renders", name);
};

/** A beat's render in a format, as the masters are cut from. */
export const beatRender = (b: string, f: FormatId) =>
  MASTERS
    ? join(MASTERS, "beats", `${b}-${f}.mp4`)
    : join(LAB, "beats", b, "renders", `${b}-${f}.mp4`);

/** The masters of `formats`, with their share copies when `share`. */
export const masters = (formats: readonly LabFormat[] = FORMATS, share = false): Rendered[] =>
  formats.flatMap((format) =>
    (share ? [false, true] : [false]).map((s) => ({ path: master(format, s), format })),
  );

/** The first picture's size, or undefined when ffprobe reads none. */
function pictureSize(path: string): { w: number; h: number } | undefined {
  const r = spawnSync(
    "ffprobe",
    [
      ...["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height"],
      ...["-of", "csv=p=0", path],
    ],
    { encoding: "utf8", timeout: 30_000 },
  );
  const [w, h] = (r.stdout ?? "").trim().split(",").map(Number);
  return r.status === 0 && w && h ? { w, h } : undefined;
}

/**
 * Why a test reading `files` cannot judge them, as its `skip`: no lab, no masters folder, a file
 * that is not there, or one that is not at the film's size. False when every file is fit.
 */
export function unfit(files: readonly Rendered[]): string | false {
  if (!present) return skip;
  const from = MASTERS ? "FV_HASHMAP_MASTERS" : "the lab";
  const fix = `set FV_HASHMAP_MASTERS to a folder of renders at the film's size (see lab.ts)`;
  if (MASTERS && !existsSync(MASTERS)) return `FV_HASHMAP_MASTERS names no folder; ${fix}`;
  const missing = files.filter((f) => !existsSync(f.path));
  if (missing[0]) {
    const name = basename(missing[0].path);
    return `${missing.length} of ${files.length} files missing from ${from}, first ${name}; ${fix}`;
  }
  const wrong = files.flatMap((f) => {
    const got = pictureSize(f.path);
    const want = SIZES[f.format];
    if (got?.w === want.w && got.h === want.h) return [];
    const is = got ? `is ${got.w}x${got.h}` : "has no readable picture";
    return [`${basename(f.path)} ${is}, the film ${want.w}x${want.h}`];
  });
  if (wrong[0]) {
    return `${wrong.length} of ${files.length} files in ${from} are the wrong size (${wrong[0]}); ${fix}`;
  }
  return false;
}

/** Each format's HyperFrames root in a beat folder. */
export const ROOTS: Record<LabFormat, string> = {
  "16x9": "index.html",
  "9x16": "vertical.html",
  "1x1": "square.html",
};

/**
 * The formats at their sizes, with the stylesheet's readable floor: 40 px cap height on the short
 * side of 16:9, x1.35 for 9:16 (54) and 50 for 1:1 (`stylesheet.md`, "The readable floor").
 */
function format({ w, h }: { w: number; h: number }, floor: number): Format {
  return {
    w,
    h,
    safe: {
      title: { x: 0.07 * w, y: 0.07 * h, w: 0.86 * w, h: 0.86 * h },
      action: { x: 0, y: 0, w, h },
      captions: { x: 0.07 * w, y: 0.8 * h, w: 0.86 * w, h: 0.13 * h },
    },
    floors: { textPx: floor, labelCapPx: floor },
  };
}

export interface Hashmap {
  film: BeatFilm;
  beats: Record<string, Beat>;
  words: Word[];
  table: CueTable;
  /** Each beat's start in film seconds. */
  starts: Map<string, number>;
  /** The published joins per format. */
  joins: Record<LabFormat, PublishedJoin[]>;
}

/**
 * The film from the edit list: every trigger a picture cue (`{t}`) at its published time, and
 * its runner pins read (`readFilm`) from the film.json in `pinned`, the imported folder unless a
 * test passes another film folder. The pin is never typed here: the lab's own beats pin
 * HyperFrames 0.10.49, the masters' version only (D44), and the importer seeds the pin a film
 * renders at. When the import fails, the film returned throws that failure as soon as it is read,
 * so a suite that builds it up front fails only the tests that use it.
 */
export function hashmap(pinned?: string): Hashmap {
  let folder: string;
  try {
    folder = pinned ?? imported();
  } catch (e) {
    // Reading a property and listing them (a spread, `Object.keys`) both throw.
    const fail = () => {
      throw e;
    };
    return new Proxy({} as Hashmap, { get: fail, ownKeys: fail });
  }
  const text = readFileSync(EDL, "utf8");
  const fps = Number(/(\d+) fps/.exec(text)?.[1]);
  const lines = text.split("\n");
  const starts = new Map<string, number>();
  const refs: BeatRef[] = [];
  for (const l of lines) {
    const m = /^\| \d+ \| ([a-z0-9-]+) \| [\d.]+ \[(\d+)\] \| [\d.]+ \[(\d+)\] \|/.exec(l);
    if (!m?.[1]) continue;
    starts.set(m[1], Number(m[2]) / fps);
    refs.push({ id: m[1], dur: (Number(m[3]) - Number(m[2])) / fps, dir: `beats/${m[1]}/` });
  }
  for (const l of lines) {
    const m = /^\| ([a-z0-9-]+) \| ([\d.]+)-([\d.]+) \| ([\d.]+) \| [\d.]+ \| [+-][\d.]+ \|$/.exec(
      l,
    );
    const ref = refs.find((r) => r.id === m?.[1]);
    if (!m || !ref) continue;
    ref.voice = {
      slice: [Number(m[2]), Number(m[3])],
      at: Number(m[4]) - (starts.get(ref.id) ?? 0),
    };
  }
  const section = (title: string) => {
    const s = text.slice(text.indexOf(title));
    return s.slice(0, s.indexOf("\n##", 4)).split("\n");
  };
  const triggers = new Map<string, Record<string, { t: number }>>();
  for (const l of section("### Trigger words against the picture")) {
    const m = /^\| ([a-z0-9-]+) \| (.+?) \| ([\d.]+) \| ([\d.]+) \|/.exec(l);
    if (!m?.[1] || !m[2]) continue;
    const own = triggers.get(m[1]) ?? {};
    own[m[2]] = { t: Number(m[3]) - (starts.get(m[1]) ?? 0) };
    triggers.set(m[1], own);
  }
  const joins: Record<LabFormat, PublishedJoin[]> = {
    "16x9": [],
    "9x16": [],
    "1x1": [],
  };
  for (const l of section("### Joins")) {
    const m =
      /^\| .+? \| (\d+) \| \*\*([\d.]+) %\*\* .*? \| \*\*([\d.]+) %\*\* .*? \| \*\*([\d.]+) %\*\*/.exec(
        l,
      );
    if (!m) continue;
    const frame = Number(m[1]);
    FORMATS.forEach((f, i) => {
      joins[f].push({ frame, pct: Number(m[i + 2]) });
    });
  }
  const f = film(refs, {
    fps: fps as 30,
    formats: FORMATS,
    runners: readFilm(folder).film.runners,
  });
  f.id = "hashmap";
  f.formats = {
    "16x9": format(SIZES["16x9"], 40),
    "9x16": format(SIZES["9x16"], 54),
    "1x1": format(SIZES["1x1"], 50),
  };
  const beats = Object.fromEntries(
    refs.map((r) => [r.id, beat(r.id, { triggers: triggers.get(r.id) ?? {} })]),
  );
  const words = parseWords(JSON.parse(readFileSync(WORDS, "utf8")));
  const { table, issues } = buildCues({ film: f, beats, words });
  if (issues.length)
    throw new Error(`the hash map's cues did not resolve: ${JSON.stringify(issues)}`);
  return { film: f, beats, words, table, starts, joins };
}

/**
 * The hash map's voice stem in film time, as `film/build.py` placed it before the voice bus (the
 * edit list's "Voice": each beat's slice of the take at its film time, 10 ms fade in, 30 ms out),
 * which is how the engine's mix places it too (`placedStem`).
 */
export function voiceStem(h: Hashmap, path: string): Promise<string> {
  return placedStem(h.film, TAKE, path);
}

/** Where a sound starts: its first sample over 3 % of its peak (the builders' `onset`). */
async function onset(file: string): Promise<number> {
  const x = await decode(file);
  let peak = 0;
  for (const v of x) peak = Math.max(peak, Math.abs(v));
  const i = x.findIndex((v) => Math.abs(v) / (peak || 1) > 0.03);
  return Math.max(0, i) / 48000;
}

/** The builders' score placeholders, muted in the approved mix (`film/build.py`, `is_score`). */
function isScore(e: Record<string, unknown>): boolean {
  if (e.kind === "score-placeholder" || e.synth === "pluck") return true;
  const what = String(e.what ?? e.action ?? "").toLowerCase();
  const file = String(e.file ?? e.src ?? "");
  return what.startsWith("score") || file.split("/").at(-1)?.includes("pluck") === true;
}

/** How far (s) from an effect's placement a picture cue may sit and be its cue: 1.5 frames. */
const CUE_REACH = 0.05;

interface PictureCue {
  name: string;
  /** Film seconds. */
  t: number;
}

/**
 * A beat's picture cues in film seconds, from the `cues` of its `beat.json` (or `shot.json`, the
 * later beats have no beat.json): flat times, lists of times, timed rows (`[t, hooks]` knocks,
 * `[name, hook, t]` stays, `[label, t]` sweeps) and b5's cues per guest. Voice triggers, notes,
 * counts and steps (`typeFrames`, `hookStep`, seeds) are not picture cues.
 */
function pictureCues(beat: string, start: number, dur: number): PictureCue[] {
  const dir = join(LAB, "beats", beat);
  const path = [join(dir, "beat.json"), join(dir, "shot.json")].find((p) => existsSync(p));
  if (!path) return [];
  const cues = (JSON.parse(readFileSync(path, "utf8")).cues ?? {}) as Record<string, unknown>;
  const out: PictureCue[] = [];
  const push = (name: string, t: number) => {
    if (t >= 0 && t <= dur) out.push({ name, t: start + t });
  };
  const add = (name: string, v: unknown, base = 0) => {
    if (/^_|^triggers$|^end$|Frames|Step|Seed/.test(name)) return;
    if (typeof v === "number") return push(name, base + v);
    if (!Array.isArray(v)) return;
    for (const item of v) {
      if (typeof item === "number") push(name, base + item);
      else if (Array.isArray(item)) {
        // A timed row: its time leads (`[t, hooks]`) or ends a labelled row (`[name, hook, t]`).
        const t = typeof item[0] === "number" ? item[0] : item.at(-1);
        if (typeof t === "number") push(name, base + t);
      }
    }
  };
  for (const [name, v] of Object.entries(cues)) add(name, v);
  // b5: every guest runs the same cues from its own start.
  const guest = cues.guest as Record<string, unknown> | undefined;
  for (const g of (cues.guests as { key: string; at: number }[] | undefined) ?? [])
    for (const [name, v] of Object.entries(guest ?? {})) add(`${g.key} ${name}`, v, g.at);
  return out;
}

/**
 * Every effect the approved mix plays (16:9 timing), with its sound: the three builders' shapes,
 * and the synthesised ticks, knocks and swishes rendered with the engine's recipes into `dir`.
 * Each effect's cue is its beat's picture cue nearest its placement (within `CUE_REACH`); an
 * effect with no picture cue near it has none, nor has a reversed sound built to peak on the lift
 * (the lift's time is not on file), so neither is judged.
 */
export async function effects(h: Hashmap, dir: string): Promise<OnsetEffect[]> {
  const out: OnsetEffect[] = [];
  let synthCount = 0;
  for (const ref of h.film.beats) {
    const start = h.starts.get(ref.id) ?? 0;
    const cues = pictureCues(ref.id, start, ref.dur);
    const sfx = JSON.parse(readFileSync(join(LAB, "beats", ref.id, "sfx.json"), "utf8")) as {
      events: Record<string, unknown>[];
    };
    for (const [i, e] of sfx.events.entries()) {
      if (isScore(e)) continue;
      const at = start + Number(e.t);
      const what = String(e.what ?? e.action ?? "");
      const subject = `${ref.id} #${i} ${what}`;
      const dur = e.dur === undefined || e.dur === null ? null : Number(e.dur);
      let sound: Pick<OnsetEffect, "file" | "in" | "dur">;
      if (typeof e.file === "string") {
        sound = { file: resolve(LAB, e.file), in: Number(e.in ?? 0), dur };
      } else if (typeof e.src === "string") {
        sound = { file: resolve(LAB, "beats", ref.id, e.src), in: Number(e.in ?? 0), dur };
      } else if (typeof e.sound === "string") {
        // From the lab repo's root, onset-trimmed; with no length, it rings out from just before.
        const file = resolve(dirname(dirname(LAB)), e.sound);
        const o = await onset(file);
        sound = { file, in: dur ? o : Math.max(0, o - 0.005), dur };
      } else {
        const recipe = (
          e.synth === "knock"
            ? { recipe: "knock", f0: Number(e.f0) }
            : e.synth === "swish"
              ? { recipe: "swish", dur: Number(e.dur ?? 0.3) }
              : { recipe: "tick" }
        ) as SynthRecipe;
        const file = join(dir, `synth-${synthCount++}.wav`);
        writeFileSync(file, wav(synthesize(recipe, 20261218)));
        sound = { file };
      }
      if (/peaks on the lift/.test(what)) {
        // Built to peak on the lift, whose time is not on file: only its own peak would cue it.
        const cueFrom = "built to peak on the lift, whose time is not on file";
        out.push({ subject, ...sound, at, cue: null, cueFrom, anchor: "peak" });
        continue;
      }
      const near = cues
        .filter((c) => Math.abs(c.t - at) <= CUE_REACH)
        .sort((p, q) => Math.abs(p.t - at) - Math.abs(q.t - at))[0];
      out.push(
        near
          ? { subject, ...sound, at, cue: near.t, cueFrom: `${ref.id} cue ${near.name}` }
          : { subject, ...sound, at, cue: null },
      );
    }
  }
  return out;
}

/** Prints the report, then requires it to pass. */
export function passes(r: CheckReport) {
  console.log(
    `[${r.kind}] ${r.ok ? "PASS" : "FAIL"}\n${r.findings
      .map(
        (f) =>
          `  ${f.ok === false ? "FAIL" : f.ok ? "ok  " : "--  "} ${f.format ?? ""} ${f.subject}: ${f.message}`,
      )
      .join("\n")}`,
  );
  assert.ok(r.ok, `${r.kind}: ${JSON.stringify(r.findings.filter((f) => f.ok === false))}`);
}
