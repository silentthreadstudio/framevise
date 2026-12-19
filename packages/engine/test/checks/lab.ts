/**
 * The hash map film as the checks see it, read from the private lab at test time. Nothing is
 * copied from it: the beat, voice, trigger and join tables come from the approved edit list
 * (`film/edl.md`), the words from `narration/E-words.json`, the effects from each beat's
 * `sfx.json`. The lab suites skip unless FV_HASHMAP_LAB points at its `projects/hashmap` folder.
 */
import { execFile } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import type { Beat, BeatFilm, BeatRef, Format, FormatId } from "@framevise/spec";
import type { OnsetEffect } from "../../src/checks/onsets.ts";
import type { PublishedJoin } from "../../src/checks/renders.ts";
import { buildCues, type CueTable, parseWords, type Word } from "../../src/cues/index.ts";
import { type SynthRecipe, synthesize, wav } from "../../src/media/synth.ts";
import { beat, film } from "../cues/film.ts";

export const LAB = process.env.FV_HASHMAP_LAB ?? "";
const EDL = join(LAB, "film", "edl.md");
const WORDS = join(LAB, "narration", "E-words.json");
export const present = LAB !== "" && existsSync(EDL) && existsSync(WORDS);
export const skip = present
  ? false
  : "set FV_HASHMAP_LAB to the lab's projects/hashmap folder to run the hash map checks";

export const FORMATS: FormatId[] = ["16x9", "9x16", "1x1"];

/** The approved master of a format, and its share copy. */
export const master = (f: FormatId, share = false) =>
  join(LAB, "film", "renders", `hashmap-${f}${share ? "-share" : ""}.mp4`);

/** A beat's approved render in a format, as the masters were cut from. */
export const beatRender = (b: string, f: FormatId) =>
  join(LAB, "beats", b, "renders", `${b}-${f}.mp4`);

/** Each format's HyperFrames root in a beat folder. */
export const ROOTS: Record<FormatId, string> = {
  "16x9": "index.html",
  "9x16": "vertical.html",
  "1x1": "square.html",
};

/**
 * The formats at their sizes, with the stylesheet's readable floor: 40 px cap height on the short
 * side of 16:9, x1.35 for 9:16 (54) and 50 for 1:1 (`stylesheet.md`, "The readable floor").
 */
function format(w: number, h: number, floor: number): Format {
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
  joins: Record<FormatId, PublishedJoin[]>;
}

/** The film from the edit list: every trigger a picture cue (`{t}`) at its published time. */
export function hashmap(): Hashmap {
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
  const joins: Record<FormatId, PublishedJoin[]> = { "16x9": [], "9x16": [], "1x1": [] };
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
  const f = film(refs, { fps: fps as 30, formats: FORMATS });
  f.id = "hashmap";
  f.formats = {
    "16x9": format(1920, 1080, 40),
    "9x16": format(1080, 1920, 54),
    "1x1": format(1080, 1080, 50),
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

/** A sound decoded to mono float samples at 48 kHz. */
function decode(file: string): Promise<Float32Array> {
  return new Promise((ok, fail) =>
    execFile(
      "ffmpeg",
      ["-v", "error", "-i", file, "-ac", "1", "-ar", "48000", "-f", "f32le", "-"],
      { encoding: "buffer", maxBuffer: 1 << 28 },
      (e, out) =>
        e
          ? fail(e)
          : ok(new Float32Array(out.buffer.slice(out.byteOffset, out.byteOffset + out.length))),
    ),
  );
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

/**
 * Every effect the approved mix plays (16:9 timing), with its sound: the three builders' shapes,
 * and the synthesised ticks, knocks and swishes rendered with the engine's recipes into `dir`.
 * Each effect's cue is where the beat places it, as the builders placed effects on their cues.
 */
export async function effects(h: Hashmap, dir: string): Promise<OnsetEffect[]> {
  const out: OnsetEffect[] = [];
  let synthCount = 0;
  for (const ref of h.film.beats) {
    const sfx = JSON.parse(readFileSync(join(LAB, "beats", ref.id, "sfx.json"), "utf8")) as {
      events: Record<string, unknown>[];
    };
    for (const [i, e] of sfx.events.entries()) {
      if (isScore(e)) continue;
      const at = (h.starts.get(ref.id) ?? 0) + Number(e.t);
      const subject = `${ref.id} #${i} ${String(e.what ?? e.action ?? "")}`;
      const dur = e.dur === undefined || e.dur === null ? null : Number(e.dur);
      if (typeof e.file === "string") {
        out.push({ subject, cue: at, at, file: resolve(LAB, e.file), in: Number(e.in ?? 0), dur });
      } else if (typeof e.src === "string") {
        const file = resolve(LAB, "beats", ref.id, e.src);
        out.push({ subject, cue: at, at, file, in: Number(e.in ?? 0), dur });
      } else if (typeof e.sound === "string") {
        // From the lab repo's root, onset-trimmed; with no length, it rings out from just before.
        const file = resolve(dirname(dirname(LAB)), e.sound);
        const o = await onset(file);
        out.push({ subject, cue: at, at, file, in: dur ? o : Math.max(0, o - 0.005), dur });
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
        out.push({ subject, cue: at, at, file });
      }
    }
  }
  return out;
}
