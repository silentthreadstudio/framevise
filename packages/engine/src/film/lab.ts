/**
 * The hash map lab's own records, read as they are (plan § 3.4): the approved edit list
 * (`film/edl.md`: beat table, voice slices, triggers, the mix), each beat's cues (`beat.json`, or
 * `shot.json` where the later beats have no beat.json) and its effects (`sfx.json`, in the three
 * builders' shapes). Read-only: nothing here writes, and every file read is a regular file whose
 * real path is inside the lab, read from the descriptor that was checked (`readLab`); a symlink
 * is refused, never followed.
 */
import { closeSync, existsSync, lstatSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { type CueTime, type FormatCueTime, FormatId, type SfxEvent } from "@framevise/spec";
import type { SynthRecipe } from "../media/index.ts";
import { RefusalError } from "../process/index.ts";
import { openSource } from "./confine.ts";

/** Whether the lab has an entry at `rel`, a symlink included (which `readLab` then refuses). */
export function labHas(lab: string, rel: string): boolean {
  try {
    lstatSync(join(lab, rel));
    return true;
  } catch {
    return false;
  }
}

/** The text of the lab file at `rel`; refuses a symlink or a file resolving outside the lab. */
export function readLab(lab: string, rel: string): string {
  const src = openSource(lab, join(lab, rel));
  if ("why" in src) {
    throw new RefusalError({ error: "validation", message: `the lab's ${rel} ${src.why}` });
  }
  try {
    return readFileSync(src.fd, "utf8");
  } finally {
    closeSync(src.fd);
  }
}

export interface LabBeat {
  id: string;
  /** Film seconds. */
  start: number;
  dur: number;
  voice?: { slice: [number, number]; at: number };
}

export interface LabTrigger {
  beat: string;
  name: string;
  /** The picture cue, in film seconds. */
  picture: number;
}

export interface EditList {
  title: string;
  fps: number;
  beats: LabBeat[];
  triggers: LabTrigger[];
  mix: {
    targetLufs: number;
    maxDbtp: number;
    voiceBus: { ratio: number; attackMs: number; releaseMs: number };
    duck: { db: number; downMs: number; upMs: number };
  };
  /** The held beat, in film seconds: voice and music are zero there. */
  hold: { from: number; to: number };
}

const bad = (message: string) =>
  new RefusalError({ error: "validation", message: `film/edl.md: ${message}` });

/** The first match of `re` in `text`, as numbers; refuses the edit list when it is missing. */
function numbers(text: string, re: RegExp, what: string): number[] {
  const m = re.exec(text);
  if (!m) throw bad(`names no ${what}`);
  return m.slice(1).map(Number);
}

/** The lines of the `###` section whose title starts with `title`, up to the next heading. */
function section(text: string, title: string): string[] {
  const at = text.indexOf(`### ${title}`);
  if (at < 0) throw bad(`has no "${title}" section`);
  const rest = text.slice(at + 4);
  const end = rest.search(/\n#{2,3} /);
  return (end < 0 ? rest : rest.slice(0, end)).split("\n");
}

/** Reads the approved edit list: the film's beats, voice, triggers and mix, as the lab shipped them. */
export function readEditList(text: string): EditList {
  const title = /^# (.+?)(?:: edit decision list)?$/m.exec(text)?.[1];
  if (!title) throw bad("has no title");
  const [fps = 0] = numbers(text, /(\d+) fps/, "frame rate");
  const beats: LabBeat[] = [];
  for (const l of text.split("\n")) {
    const m = /^\| \d+ \| ([a-z0-9-]+) \| [\d.]+ \[(\d+)\] \| [\d.]+ \[(\d+)\] \|/.exec(l);
    if (m?.[1])
      beats.push({ id: m[1], start: Number(m[2]) / fps, dur: (Number(m[3]) - Number(m[2])) / fps });
  }
  if (beats.length === 0) throw bad("has no picture table");
  for (const l of section(text, "Voice")) {
    const m = /^\| ([a-z0-9-]+) \| ([\d.]+)-([\d.]+) \| ([\d.]+) \| [\d.]+ \| [+-][\d.]+ \|$/.exec(
      l,
    );
    const beat = beats.find((b) => b.id === m?.[1]);
    if (m && beat)
      beat.voice = { slice: [Number(m[2]), Number(m[3])], at: round(Number(m[4]) - beat.start) };
  }
  const triggers: LabTrigger[] = [];
  for (const l of section(text, "Trigger words against the picture")) {
    const m = /^\| ([a-z0-9-]+) \| (.+?) \| ([\d.]+) \| ([\d.]+) \|/.exec(l);
    if (m?.[1] && m[2]) triggers.push({ beat: m[1], name: m[2], picture: Number(m[3]) });
  }
  const [ratio = 0, attackMs = 0, releaseMs = 0] = numbers(
    text,
    /(\d+(?:\.\d+)?):1 RMS compressor, ([\d.]+)\/([\d.]+) ms/,
    "voice compressor",
  );
  const [targetLufs = 0] = numbers(text, /master gain to (-[\d.]+) LUFS/, "loudness target");
  const [maxDbtp = 0] = numbers(text, /limiter at (-[\d.]+) dBTP/, "true-peak ceiling");
  const [db = 0, downMs = 0, upMs = 0] = numbers(
    text,
    /ducked -([\d.]+) dB under every voiced span \(([\d.]+) ms down, ([\d.]+) ms back up/,
    "duck",
  );
  const [from = 0, to = 0] = numbers(text, /gated to zero over ([\d.]+)-([\d.]+) s/, "held beat");
  return {
    title,
    fps,
    beats,
    triggers,
    mix: {
      targetLufs,
      maxDbtp,
      voiceBus: { ratio, attackMs, releaseMs },
      duck: { db, downMs, upMs },
    },
    hold: { from, to },
  };
}

/**
 * A beat's lab cue file, with its path in the lab: `beat.json`, else `shot.json`; undefined when
 * it has neither.
 */
function cueFile(
  lab: string,
  beat: string,
): { file: string; json: Record<string, unknown> } | undefined {
  const file = ["beat.json", "shot.json"]
    .map((name) => `beats/${beat}/${name}`)
    .find((rel) => existsSync(join(lab, rel)));
  return file
    ? { file, json: JSON.parse(readLab(lab, file)) as Record<string, unknown> }
    : undefined;
}

/** A beat's `shot.json` (its share of the world: rack, coats, per-format positions), if any. */
export function shotOf(lab: string, beat: string): Record<string, unknown> | undefined {
  const path = join(lab, "beats", beat, "shot.json");
  return existsSync(path)
    ? (JSON.parse(readLab(lab, relative(lab, path))) as Record<string, unknown>)
    : undefined;
}

/** Names that are not picture times: notes, the trigger block, counts, steps and seeds. */
const NOT_A_CUE = /^_|^triggers$|^end$|Frames|Step|Seed|^__proto__$/;

/**
 * A beat's animation cues as beat-local `{t}` times, inside the beat: flat times, lists of times,
 * timed rows (`[t, hooks]` knocks, `[name, hook, t]` stays, `[label, t]` sweeps), b5's cues
 * per guest (`<guest> <cue>`, from the guest's own start) and a time per format (b6's `typeSum`),
 * whose single time is 16:9's. The composition keeps reading its own files; these are the times
 * the spec and the checks see. A format time outside the beat, or a format value that is not a
 * time, is dropped, and `warn` hears of it with the lab file the cues came from. So does a cue
 * timed per format in `shot.json` whose name a mark can hold: the approved mix (`film/build.py`,
 * `events`) reads per-format cues from `beat.json` only, so an effect on such a cue moves with it
 * here but did not there.
 */
export function beatCues(
  lab: string,
  beat: string,
  dur: number,
  warn: (message: string, file: string) => void = () => {},
): Record<string, FormatCueTime | CueTime[]> {
  const source = cueFile(lab, beat);
  const cues = (source?.json.cues ?? {}) as Record<string, unknown>;
  const file = source?.file ?? `beats/${beat}/beat.json`;
  const say = (message: string) => warn(message, file);
  const out: Record<string, FormatCueTime | CueTime[]> = {};
  const add = (name: string, value: unknown, base = 0) => {
    if (NOT_A_CUE.test(name)) return;
    const inBeat = (t: unknown): t is number =>
      typeof t === "number" && base + t >= 0 && base + t <= dur;
    if (typeof value === "object" && value !== null && !Array.isArray(value)) {
      const own = value as Record<string, unknown>;
      const named = FormatId.options.filter((f) => own[f] !== undefined);
      if (named.length === 0) return; // Not a time per format, such as b5's guest block.
      const notTime = (f: FormatId) => `${beat} cue "${name}": its ${f} value is not a time`;
      const single = own["16x9"];
      if (!inBeat(single)) {
        say(
          single === undefined || typeof single === "number"
            ? `${beat} cue "${name}" has no 16x9 time inside the beat, so it was not imported`
            : `${notTime("16x9")}, so it was not imported`,
        );
        return;
      }
      const formats: Partial<Record<FormatId, CueTime>> = {};
      for (const f of named) {
        const t = own[f];
        if (inBeat(t)) formats[f] = { t: round(base + t) };
        else if (typeof t !== "number") say(`${notTime(f)}; ${f} keeps 16x9's`);
        else say(`${beat} cue "${name}": its ${f} time is outside the beat; ${f} keeps 16x9's`);
      }
      out[name] = { t: round(base + single), formats };
      // A name a mark cannot hold carries no effect here either; beatEffects warns of that.
      if (file.endsWith("/shot.json") && !/\s/.test(name)) {
        say(
          `${beat} cue "${name}" is timed per format in shot.json; the approved mix moved effects ` +
            "only on beat.json's cues, so an effect on this one moves here but did not there",
        );
      }
      return;
    }
    const times: number[] = [];
    const push = (t: unknown) => {
      if (inBeat(t)) times.push(base + t);
    };
    if (typeof value === "number") push(value);
    else if (Array.isArray(value)) {
      for (const item of value) {
        if (Array.isArray(item)) push(typeof item[0] === "number" ? item[0] : item.at(-1));
        else push(item);
      }
    }
    if (times.length === 0) return;
    const ts = times.map((t) => ({ t: round(t) }));
    out[name] = typeof value === "number" ? (ts[0] as CueTime) : ts;
  };
  for (const [name, value] of Object.entries(cues)) add(name, value);
  const guest = cues.guest as Record<string, unknown> | undefined;
  for (const g of (cues.guests as { key?: unknown; at?: unknown }[] | undefined) ?? []) {
    if (typeof g.key !== "string" || typeof g.at !== "number") continue;
    for (const [name, value] of Object.entries(guest ?? {})) add(`${g.key} ${name}`, value, g.at);
  }
  return out;
}

/** Where an effect's sound comes from: a recorded file in the lab repo, or a synth recipe. */
export type LabSound = { file: string } | { synth: SynthRecipe };

/** One effect of a beat, as the spec places it, with its sound still to become an asset. */
export interface LabEffect {
  event: Omit<SfxEvent, "asset">;
  sound: LabSound;
}

/** The builders' score placeholders, muted in the approved mix (`film/build.py`, `is_score`). */
function isScore(e: Record<string, unknown>): boolean {
  if (e.kind === "score-placeholder" || e.synth === "pluck") return true;
  const what = String(e.what ?? e.action ?? "").toLowerCase();
  const file = String(e.file ?? e.src ?? "");
  return what.startsWith("score") || file.split("/").at(-1)?.includes("pluck") === true;
}

/**
 * A beat's effects from its `sfx.json`, in the three builders' shapes: `file` from the hash map
 * folder, `src` from the beat folder, `sound` from the lab repo's root, or a `synth` recipe. The
 * score placeholders are left out, as the approved mix muted them; `id` is the lab's index (`s3`).
 * An effect at the 16:9 time of one of the beat's `cues` that is timed per format plays on that
 * cue, so it moves with it in each format (`film/build.py`, `events`: b6's typing). A cue whose
 * name a mark cannot hold (one with a space) cannot carry it, so `warn` hears of such an effect;
 * not of one on b5's guest cues, which build.py never moves an effect with either.
 */
export function beatEffects(
  lab: string,
  beat: string,
  cues: Readonly<Record<string, FormatCueTime | CueTime[]>> = {},
  warn: (message: string) => void = () => {},
): LabEffect[] {
  const path = join(lab, "beats", beat, "sfx.json");
  if (!existsSync(path)) return [];
  const events = ((JSON.parse(readLab(lab, relative(lab, path))) as { events?: unknown }).events ??
    []) as Record<string, unknown>[];
  // The per-format cues by their 16:9 time, to 4 places as build.py matches them; a later cue at
  // the same time wins, as there. A name a mark cannot hold (one with a space) is kept apart,
  // when it is one of the cue file's own cues: build.py reads those, never the guests' cues.
  const own = new Set(Object.keys((cueFile(lab, beat)?.json.cues ?? {}) as object));
  const perFormat = new Map<number, string>();
  const unmarkable = new Map<number, string>();
  for (const [name, cue] of Object.entries(cues)) {
    if (Array.isArray(cue) || !("t" in cue) || !cue.formats) continue;
    if (!/\s/.test(name)) perFormat.set(round4(cue.t), name);
    else if (own.has(name)) unmarkable.set(round4(cue.t), name);
  }
  const out: LabEffect[] = [];
  for (const [i, e] of events.entries()) {
    if (isScore(e)) continue;
    let sound: LabSound;
    if (typeof e.file === "string") sound = { file: resolve(lab, e.file) };
    else if (typeof e.src === "string") sound = { file: resolve(lab, "beats", beat, e.src) };
    else if (typeof e.sound === "string") sound = { file: resolve(dirname(dirname(lab)), e.sound) };
    else if (e.synth === "knock") sound = { synth: { recipe: "knock", f0: Number(e.f0) } };
    else if (e.synth === "swish") sound = { synth: { recipe: "swish", dur: Number(e.dur ?? 0.3) } };
    else sound = { synth: { recipe: "tick" } };
    const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
    const inS = num(e.in);
    const dur = num(e.dur);
    const pan = num(e.pan);
    const t = round(Math.max(0, Number(e.t)));
    const cue = perFormat.get(round4(t));
    const spaced = cue === undefined ? unmarkable.get(round4(t)) : undefined;
    if (spaced !== undefined) {
      warn(
        `${beat} effect s${i} is at cue "${spaced}"'s 16x9 time, but a mark cannot name a cue ` +
          "with a space, so the effect keeps 16x9's time in every format",
      );
    }
    out.push({
      event: {
        id: `s${i}`,
        at: cue === undefined ? { t } : { mark: `beat:${beat}.cue:${cue}` },
        ...(inS !== undefined && inS >= 0 ? { in: inS } : {}),
        ...(dur !== undefined && dur > 0 ? { dur } : {}),
        gainDb: Number(e.gain_db ?? 0),
        ...(pan === undefined ? {} : { pan: Math.max(-1, Math.min(1, pan)) }),
        kind: e.kind === "accent" ? "accent" : "action",
        what: String(e.what ?? e.action ?? "") || `effect ${i}`,
      },
      sound,
    });
  }
  return out;
}

const round4 = (t: number) => Math.round(t * 1e4) / 1e4;

/** Seconds rounded to the microsecond, so float noise never reaches a written file. */
export function round(t: number): number {
  return Math.round(t * 1e6) / 1e6;
}
