/**
 * The lock: what of a film can move something, as it was when the owner approved the grey film, and
 * what of that differs now. A submit of a step that shows its outputs keeps the fingerprint beside
 * it, and its approval makes that what later submits are compared with.
 *
 * It compares the film's instructions (`film.json`, the cue table and each scene's files) and never
 * the picture: a style in a scene's `look/` could still push a thing, and this does not see it. The
 * sources and the music are not here: the grey film's approval hashes them (`process/inputs.ts`),
 * and a change to one opens that approval again before anything is compared here.
 */
import { createHash } from "node:crypto";
import { readdirSync, realpathSync, statSync } from "node:fs";
import { posix } from "node:path";
import type { FilmLock, Stage } from "@framevise/spec";
import { buildCues } from "../cues/index.ts";
import type { Journal } from "../journal/index.ts";
import { beatSpans } from "../media/assemble.ts";
import { RefusalError } from "../process/refusal.ts";
import { inside } from "./confine.ts";
import { SWAP } from "./fingerprint.ts";
import { neverDrawn } from "./picture.ts";
import { readFilm, readFilmFile } from "./read.ts";

/** The gate whose approval is the lock, on whichever step it is. */
export const GREY_GATE = "animatic";
/** The gates before the hardest scene: at these nothing moves, whatever the owner has said. */
const BEFORE_HARDEST = new Set(["look", "styleframes"]);

/** The fields of `film.json` that cannot move anything. */
const FREE = new Set([
  "title",
  "idea",
  "deliverables",
  "budget",
  "capabilities",
  "intendedBlack",
  "intendedStill",
]);
/** Those the grey film's approval hashes itself. */
const SOURCES = new Set(["sources", "timeline"]);

/** In a scene's folder, everything is movement but these. */
const NOT_MOVEMENT = new Set(["look", "renders", "times.js"]);
/** What a render draws of HyperFrames' own folder that could move a thing. */
const STUDIO = ["studio-motion.json", "studio-manual-edits.json"];

const sha = (data: string | Buffer) => createHash("sha256").update(data).digest("hex");

/** A hash of a value, the same however its objects' keys are ordered. */
const hashOf = (value: unknown): string =>
  sha(
    JSON.stringify(value ?? null, (_, v) =>
      v && typeof v === "object" && !Array.isArray(v)
        ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1)))
        : v,
    ),
  );

/**
 * The step whose approval is the lock. None in a film that draws its look first: such a film takes
 * today's gates too, and its scenes keep no `look/` apart, so nothing of it is compared.
 */
export function greyStep(stages: readonly Stage[]): Stage | undefined {
  const at = stages.findIndex((s) => s.gate === GREY_GATE);
  const look = stages.findIndex((s) => s.gate === "look");
  return at >= 0 && (look < 0 || at < look) ? stages[at] : undefined;
}

/** The film's fingerprint as it is now; refuses a film that cannot be read. */
export function lockOf({ dir }: { dir: string }): FilmLock {
  const { dir: root, film, beats, words } = readFilm(dir);
  if (!("beats" in film)) {
    throw new RefusalError({
      error: "validation",
      message: 'film.json is one composition now, and the grey film has scenes: put "beats" back',
    });
  }
  const { beats: refs, formats, world, sound, ...rest } = film;
  const { tokens: _, text, ...otherWorld } = world;
  const { mix: __, music: ___, ...otherSound } = sound;
  const other = Object.entries({
    ...rest,
    ...prefixed("world", otherWorld),
    ...prefixed("sound", otherSound),
  }).filter(([name]) => !FREE.has(name) && !SOURCES.has(name));

  const { table } = buildCues({ film, beats, words });
  const spans = beatSpans(refs, film.fps);
  const scenes = refs.map((ref, i) => {
    const { id, dur, ...entry } = ref;
    const cues: Record<string, Record<string, number>> = {};
    for (const cue of table.cues) {
      if (cue.beat !== id || cue.kind === "sfx") continue;
      const nth = cue.index === undefined ? "" : ` ${cue.index + 1}`;
      const frames = Object.entries(cue.frames).map(([f, at]) => [f, at - (spans[i]?.from ?? 0)]);
      cues[`${cue.kind} "${cue.name}"${nth}`] = Object.fromEntries(frames);
    }
    const pages = Object.values(beats[id]?.roots ?? {});
    return { id, dur, entry: hashOf(entry), cues, files: movementFiles(root, ref.dir, pages) };
  });

  return {
    fps: film.fps,
    formats: Object.fromEntries(
      Object.entries(formats).map(([id, { floors: _, ...format }]) => [id, hashOf(format)]),
    ),
    text: Object.fromEntries(Object.entries(text).map(([id, said]) => [id, hashOf(said)])),
    other: Object.fromEntries(other.map(([name, value]) => [name, hashOf(value)])),
    scenes,
  };
}

const prefixed = (name: string, of: object) =>
  Object.fromEntries(Object.entries(of).map(([key, value]) => [`${name}.${key}`, value]));

/**
 * The hash of each file of a scene's folder that is movement, and of each page it names elsewhere,
 * by its path in the film. A link counts as what it leads to.
 */
function movementFiles(
  root: string,
  dir: string,
  pages: readonly string[],
): Record<string, string> {
  const folder = posix.join(dir, ".").replace(/\/$/, "");
  const files: Record<string, string> = {};
  const add = (path: string) => {
    const bytes = readFilmFile(root, path);
    files[path] = path === posix.join(folder, "beat.json") ? withoutEffects(bytes) : sha(bytes);
  };
  /** The real folders being walked, so a link back to one of them ends there. */
  const above = new Set<string>();
  const walk = (at: string) => {
    const real = realpathSync(posix.join(root, at));
    if (above.has(real)) return;
    if (real !== root && !inside(root, real)) {
      throw new RefusalError({
        error: "validation",
        message: `${at} leads outside the film folder; put a copy of what it holds in its place`,
      });
    }
    above.add(real);
    for (const name of readdirSync(real).sort()) {
      const path = posix.join(at, name);
      if (at === folder && NOT_MOVEMENT.has(name)) continue;
      if (neverDrawn(path, false) || SWAP.test(path)) continue;
      if (name === ".hyperframes") {
        for (const own of STUDIO) {
          if (statSync(posix.join(root, path, own), { throwIfNoEntry: false })) {
            add(posix.join(path, own));
          }
        }
        continue;
      }
      const found = statSync(posix.join(root, path), { throwIfNoEntry: false });
      if (!found) files[path] = "leads nowhere";
      else if (found.isDirectory()) walk(path);
      else add(path);
    }
    above.delete(real);
  };
  walk(folder);
  for (const page of pages) if (!page.startsWith(`${folder}/`)) add(page);
  return files;
}

/** `beat.json` without its effects, which are not timing. */
function withoutEffects(bytes: Buffer): string {
  try {
    const { sfx: _, ...beat } = JSON.parse(bytes.toString("utf8"));
    return hashOf(beat);
  } catch {
    return sha(bytes);
  }
}

/** What differs between the lock and the film at `dir` as it is now, each in words. */
export const moved = (lock: FilmLock, film: { dir: string }): string[] =>
  differences(lock, lockOf(film));

const count = (n: number, thing: string) => `${n} ${thing}${n === 1 ? "" : "s"}`;

type How = "new" | "gone" | "changed";

/** The keys whose values differ between two records, with what happened to each. */
function changes<T>(was: Record<string, T>, is: Record<string, T>): [name: string, how: How][] {
  return [...new Set([...Object.keys(was), ...Object.keys(is)])].flatMap(
    (name): [string, How][] => {
      if (!Object.hasOwn(was, name)) return [[name, "new"]];
      if (!Object.hasOwn(is, name)) return [[name, "gone"]];
      return was[name] === is[name] ? [] : [[name, "changed"]];
    },
  );
}

/** What differs between two fingerprints, each in words that name the scene or the file. */
export function differences(was: FilmLock, is: FilmLock): string[] {
  const lines: string[] = [];
  if (was.fps !== is.fps) lines.push(`the film runs at ${is.fps} fps, not ${was.fps}`);
  for (const [id, how] of changes(was.formats, is.formats)) {
    const said = {
      new: `a new format ${id}`,
      gone: `format ${id} was taken out`,
      changed: `the size or safe zones of format ${id} changed`,
    };
    lines.push(said[how]);
  }
  for (const [id, how] of changes(was.text, is.text)) {
    const said = { new: "is new", gone: "was taken out", changed: "changed" };
    lines.push(`the words on screen "${id}" ${said[how]}`);
  }
  for (const [name] of changes(was.other, is.other)) lines.push(`film.json's ${name} changed`);

  const before = new Map(was.scenes.map((s) => [s.id, s]));
  const now = new Set(is.scenes.map((s) => s.id));
  for (const { id } of was.scenes) if (!now.has(id)) lines.push(`scene "${id}" was taken out`);
  const order = (scenes: FilmLock["scenes"], other: { has(id: string): boolean }) =>
    JSON.stringify(scenes.map((s) => s.id).filter((id) => other.has(id)));
  if (order(was.scenes, now) !== order(is.scenes, before)) {
    lines.push("the scenes are in another order");
  }
  is.scenes.forEach((scene, i) => {
    const name = `scene ${i + 1}`;
    const old = before.get(scene.id);
    if (!old) {
      lines.push(`${name} ("${scene.id}") is new`);
      return;
    }
    if (old.dur !== scene.dur) {
      const by = Math.round(Math.abs(scene.dur - old.dur) * 1000) / 1000;
      lines.push(`${name} is ${by} s ${scene.dur > old.dur ? "longer" : "shorter"}`);
    }
    if (old.entry !== scene.entry) lines.push(`${name}'s entry in film.json changed`);
    const cued = cueDifferences(old.cues, scene.cues, name);
    lines.push(...cued);
    for (const [path, how] of changes(old.files, scene.files)) {
      // A cue already named says what changed in its own file.
      if (cued.length > 0 && path.endsWith("/beat.json") && how === "changed") continue;
      const said = { new: "is new", gone: "is gone", changed: "changed" };
      lines.push(`${path} ${said[how]}`);
    }
  });
  return lines;
}

function cueDifferences(
  was: FilmLock["scenes"][number]["cues"],
  is: FilmLock["scenes"][number]["cues"],
  scene: string,
): string[] {
  return [...new Set([...Object.keys(was), ...Object.keys(is)])].flatMap((cue) => {
    const [old, now] = [was[cue], is[cue]];
    if (!old) return [`${cue} of ${scene} is new`];
    if (!now) return [`${cue} of ${scene} is gone or names no time`];
    const formats = Object.keys(now).filter((f) => old[f] !== undefined);
    const by = new Map<number, string[]>();
    for (const f of formats) {
      const d = (now[f] ?? 0) - (old[f] ?? 0);
      if (d !== 0) by.set(d, [...(by.get(d) ?? []), f]);
    }
    return [...by].map(([d, moved]) => {
      const where = moved.length === formats.length ? "" : ` in ${moved.join(" and ")}`;
      return `${cue} of ${scene} is ${count(Math.abs(d), "frame")} ${d > 0 ? "later" : "earlier"}${where}`;
    });
  });
}

/**
 * What the owner has approved of the film since the grey film stands approved: `grey` as he saw it
 * there, `latest` as he saw it at the last approval since. Undefined when no approval of the grey
 * film stands, or it kept no fingerprint: then nothing is compared.
 */
export function approvedLocks(journal: Journal, slug: string) {
  const id = `${slug}.${GREY_GATE}`;
  const gate = journal.gates(slug).find((g) => g.gate_id === id);
  if (gate?.status !== "decided" || gate.decision.verdict !== "approve") return undefined;
  const decisions = journal.decisions(slug);
  const submissions = journal.submissions(slug);
  const since = decisions.findLast((d) => d.gate_id === id && d.decision.verdict === "approve");
  const approvals = decisions.filter(
    (d) => d.decision.verdict === "approve" && d.seq >= (since?.seq ?? 0),
  );
  const locks = approvals.flatMap((d) => {
    const seen = submissions.findLast(
      (s) => `${slug}.${s.stage.gate}` === d.gate_id && s.seq < d.seq,
    );
    return seen?.stage.lock ? [{ gate: d.gate_id, lock: seen.stage.lock }] : [];
  });
  const grey = locks.find((l) => l.gate === id)?.lock;
  const latest = locks.at(-1)?.lock;
  if (!grey || !latest) return undefined;
  /** Whether the owner sent `gate` back since: from the hardest scene on, that lets it move. */
  const noted = (gate: string) =>
    !BEFORE_HARDEST.has(gate) &&
    decisions.some(
      (d) =>
        d.gate_id === `${slug}.${gate}` &&
        d.decision.verdict === "changes" &&
        d.seq > (since?.seq ?? 0),
    );
  return { grey, latest, noted };
}
