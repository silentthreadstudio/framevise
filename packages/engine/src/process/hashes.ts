/**
 * The inputs of an approval as the files are now (`inputs.ts` says which there are), each hashed.
 */
import { createHash } from "node:crypto";
import { readdirSync, realpathSync, statSync } from "node:fs";
import { join, posix } from "node:path";
import { type Film, FilmSource, type FormatId, filmSources, type Stage } from "@framevise/spec";
import { inside } from "../film/confine.ts";
import { DELIVERABLE_RENDERS } from "../film/fingerprint.ts";
import { pictureOf } from "../film/made.ts";
import {
  countingBeatWhole,
  type Digests,
  fileDigest,
  identity,
  Moved,
  PASSES,
  parts,
} from "../film/picture.ts";
import { measureTakes, readFilm, readFilmJson } from "../film/read.ts";
import type { Journal } from "../journal/index.ts";
import { readManifest } from "../manifest/index.ts";
import { soundOf } from "../media/sound.ts";
import {
  approvalRests,
  approvalsOf,
  type Input,
  type Inputs,
  olderHashes,
  REFERENCES,
  SKETCHES,
  SKETCHES_TOLD,
  UNTIL_APPROVED,
} from "./inputs.ts";
import { RefusalError } from "./refusal.ts";
import { sketchTold } from "./sketches.ts";

const sha = (text: string) => createHash("sha256").update(text).digest("hex");

/** By step, what reads the areas its owner is shown the film with. */
const AREAS_READ_BY: Record<string, string> = {
  styleframes: "framevise render styleframes",
  beat: "framevise check",
  film: "framevise check",
};

const SKETCH_RECORD = /^sketches\/[^/]+\/sketch\.json(\.tmp)?$/;

/** JSON with every object's keys in order, so writing the same values again changes nothing. */
const canonical = (value: unknown): string =>
  JSON.stringify(value, (_, v) =>
    v && typeof v === "object" && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1)))
      : v,
  );

/**
 * The methods behind the hashes that are not of a file's own bytes: raise one when `pictureOf` or
 * `soundOf` comes to hash the same film differently, and no approval is asked again for that alone.
 * Every picture method named here must have today's value given for a hash recorded by it
 * (`olderHashes`): with none, `changedInputs` says nothing of the picture. That is what happens to
 * a method this engine does not know, one a later engine recorded: only a thing gone is a change.
 *
 * `picture-1` asked nothing about fonts and `picture-2` counted the areas; `picture-3` does not,
 * since an approval now records them on a line of their own.
 */
export const PICTURE_METHOD = "picture-3";
const AREAS_COUNTED = "picture-2";
const FONTS_UNASKED = "picture-1";
export const SOUND_METHOD = "sound-1";

/** The hashes of sound files, kept beside each caller's `digests` and dropped with them. */
const soundDigests = new WeakMap<Digests, Map<string, string>>();

/**
 * The inputs of the approval of `stage` as the files are now. What is not there, or cannot be read,
 * has no entry. `digests` keeps each file's hash until the file is touched, so a large source is
 * read once however often it is asked for.
 */
export async function approvalInputs(
  journal: Journal,
  film: { slug: string; dir: string },
  stages: readonly Stage[],
  stage: string,
  digests: Digests,
): Promise<Inputs> {
  // Before the film is read for the submit, which judges its pieces against what is measured.
  await measureTakes(film.dir);
  for (let pass = 1; ; pass++) {
    try {
      return await collect(journal, film, stages, stage, digests);
    } catch (e) {
      if (!(e instanceof Moved) || pass === PASSES) throw e;
    }
  }
}

async function collect(
  journal: Journal,
  film: { slug: string; dir: string },
  stages: readonly Stage[],
  stage: string,
  digests: Digests,
): Promise<Inputs> {
  const { dir } = film;
  const inputs: Inputs = {};
  /** The drawn ones as the method that recorded each gave them, where that is an earlier one. */
  const older: Inputs = {};
  olderHashes.set(inputs, older);
  const outputs = (id: string) => stages.find((s) => s.id === id)?.expects ?? [];
  /**
   * What these inputs will be compared with: what the gate that waits was submitted with, else
   * what its approval recorded.
   */
  const gate = `${film.slug}.${stages.find((s) => s.id === stage)?.gate}`;
  const { recorded, submitted } = approvalsOf(journal, film.slug, gate);
  const waiting = journal
    .gates(film.slug)
    .some((g) => g.gate_id === gate && g.status === "pending");
  const record = waiting ? submitted?.inputs : recorded;

  /** The file at a path of the film, when it is one and lies in the film. */
  const real = (path: string) => {
    try {
      const at = realpathSync(join(dir, path));
      return inside(realpathSync(dir), at) ? at : undefined;
    } catch {
      return undefined;
    }
  };
  const file = async (path: string) => {
    const at = real(path);
    const found = at === undefined ? undefined : statSync(at, { bigint: true });
    if (at === undefined || !found?.isFile()) return;
    const listed = identity(found);
    const key = `${at}\0${listed}`;
    const digest = digests.get(key) ?? fileDigest(at, listed);
    digests.set(key, digest);
    digest.catch(() => digests.delete(key));
    try {
      inputs[path] = await digest;
    } catch (e) {
      if (e instanceof Moved) throw e;
      // What may not be read is as good as missing.
    }
  };
  /**
   * A folder's files, and the list of them, so one added is a change too. Not of the measurements:
   * one added backs a new number and changes nothing that was approved.
   */
  const folder = async (path: string) => {
    const names: string[] = [];
    const seen = new Set<string>();
    const walk = (at: string) => {
      const found = real(at);
      if (found === undefined || seen.has(found) || !statSync(found).isDirectory()) return;
      seen.add(found);
      for (const name of readdirSync(found).sort()) {
        if (name.startsWith(".")) continue;
        const own = posix.join(at, name);
        // A sketch's record is the engine's own word on it, written as the concept is submitted.
        if (SKETCH_RECORD.test(own)) continue;
        const to = real(own);
        if (to !== undefined && statSync(to).isDirectory()) walk(own);
        else names.push(own);
      }
    };
    walk(path.replace(/\/$/, ""));
    if (!seen.size) return;
    if (path !== "research/measurements/") inputs[path] = sha(canonical(names));
    for (const name of names) await file(name);
  };
  const path = (at: string) => (at.endsWith("/") ? folder(at) : file(at));

  const json = (): Film | undefined => {
    try {
      const value = readFilmJson(dir, "film.json");
      return typeof value === "object" && value !== null ? (value as Film) : undefined;
    } catch (e) {
      if (!(e instanceof RefusalError)) throw e;
      return undefined;
    }
  };
  /** What the look writes in `film.json`: its colours and type, and each format's text floors. */
  const lookInFilm = () => {
    const spec = json();
    const tokens = spec?.world?.tokens;
    if (tokens !== undefined) inputs["film.json world.tokens"] = sha(canonical(tokens));
    for (const [format, size] of Object.entries(spec?.formats ?? {})) {
      const floors = size?.floors;
      if (floors !== undefined) {
        inputs[`film.json formats.${format}.floors`] = sha(canonical(floors));
      }
    }
  };
  const listed = () => {
    const spec = json();
    if (!spec) return undefined;
    let sources: unknown;
    try {
      sources = filmSources(spec);
    } catch {
      return undefined;
    }
    return Array.isArray(sources) && sources.every((s) => FilmSource.safeParse(s).success)
      ? sources
      : undefined;
  };
  const asset = async (id: string) => {
    let files: { path: string }[] = [];
    try {
      files = readManifest(dir).find((row) => row.id === id)?.files ?? [];
    } catch (e) {
      if (!(e instanceof RefusalError)) throw e;
    }
    for (const f of files) await file(f.path);
  };

  /** The videos there are of the film, or of each beat; with what each would be made from. */
  const videos = async (of: "beats" | "film") => {
    const spec = json();
    const formats = Object.keys(spec?.formats ?? {}) as FormatId[];
    if (!spec) return;
    if (of === "beats") {
      for (const ref of "beats" in spec ? spec.beats : []) {
        for (const format of formats) {
          await file(posix.join(ref.dir, "renders", `${ref.id}-${format}.mp4`));
        }
      }
      return;
    }
    // A format added has no name among an earlier approval's: the list of them says it.
    inputs["the film's formats"] = sha(canonical([...formats].sort()));
    for (const format of formats) {
      const video = `${DELIVERABLE_RENDERS}/${spec.id}-${format}.mp4`;
      await file(video);
      if (inputs[video] !== undefined) await madeFrom(format);
    }
  };
  const madeFrom = async (format: FormatId) => {
    try {
      const own = readFilm(dir);
      const drawn = async (name: string, beat?: string) => {
        const hash = (read = digests, fonts?: "unasked") =>
          pictureOf(journal, film, own.film, format, beat, read, fonts);
        inputs[name] = `${PICTURE_METHOD}:${await hash()}`;
        const was = record?.[name];
        const whole = countingBeatWhole(digests);
        if (was?.startsWith(`${AREAS_COUNTED}:`)) {
          older[name] = `${AREAS_COUNTED}:${await hash(whole)}`;
        } else if (was?.startsWith(`${FONTS_UNASKED}:`)) {
          older[name] = `${FONTS_UNASKED}:${await hash(whole, "unasked")}`;
        }
      };
      for (const part of parts(own.film)) {
        const beat = "beats" in own.film ? part.id : undefined;
        await drawn(`beat ${part.id} as drawn in ${format}`, beat);
        if (beat === undefined) break;
      }
      // The beats' order and number, by the hash `submit film` holds the video to.
      await drawn(`the film as drawn in ${format}`);
      const known = soundDigests.get(digests) ?? new Map<string, string>();
      soundDigests.set(digests, known);
      const sound = await soundOf(own, undefined, format, known);
      inputs[`the film's sound in ${format}`] = `${SOUND_METHOD}:${sound.hash}`;
    } catch (e) {
      // A film that cannot be drawn leaves these out, which reads as changed.
      const unreadable = typeof (e as { code?: unknown }).code === "string";
      if (e instanceof Moved || !(e instanceof RefusalError || unreadable)) throw e;
    }
  };

  /**
   * Each scene's areas, apart from the picture, which they are no part of: they excuse text from
   * being read, so the owner approves them. One per scene, so that a refusal names it. After its
   * approval only the film's gate is held to them (`recordable`).
   */
  const areas = (command: string) => {
    const spec = json();
    const list: unknown = spec && "beats" in spec ? spec.beats : undefined;
    const scenes = Array.isArray(list) ? list : [];
    /** A scene `film.json` does not name whole is left out, which reads as changed. */
    const named = scenes.filter(
      (ref): ref is { id: string; dir: string } =>
        typeof ref?.id === "string" && typeof ref.dir === "string",
    );
    const nameOf = (scene: string) => `scene ${scene}'s areas, which ${command} reads,`;
    const none = sha(canonical([]));
    for (const ref of named) {
      try {
        const file = posix.join(ref.dir, "beat.json");
        const beat = readFilmJson(dir, file) as { glanceAreas?: unknown } | null;
        if (typeof beat !== "object" || beat === null) continue;
        inputs[nameOf(ref.id)] = sha(canonical(beat.glanceAreas ?? []));
      } catch (e) {
        // Left out, which reads as changed.
        if (!(e instanceof RefusalError)) throw e;
      }
    }
    // A scene taken out of the film names no area now: only one that had some is a change.
    if (!Array.isArray(list) || named.length !== list.length) return;
    const listed = new Set(named.map((ref) => nameOf(ref.id)));
    for (const name of Object.keys({ ...recorded, ...submitted?.inputs })) {
      if (/^scene \S+'s areas, /.test(name) && !listed.has(name)) inputs[name] = none;
    }
  };

  const read: Record<Input, () => Promise<unknown> | unknown> = {
    "idea.md": () => file("idea.md"),
    "the concept": async () => {
      // Nor the sketches: nothing is made from them that a change to one would undo.
      for (const at of outputs("concept")) {
        if (at !== "concepts.md" && at !== SKETCHES) await path(at);
      }
    },
    "concept outputs": async () => {
      for (const at of outputs("concept")) await path(at);
      // With no sketch yet, so that the first one made while the gate waits is a change too.
      if (!outputs("concept").includes(SKETCHES)) return;
      inputs[SKETCHES] ??= sha(canonical([]));
      // The records are left out above; what they tell the owner of each idea is held here.
      inputs[SKETCHES_TOLD] = sketchTold(dir);
    },
    "research outputs": async () => {
      // No later approval rests on the references.
      for (const at of outputs("research")) {
        if (at !== REFERENCES) await path(at);
        else if (stage === "research") {
          await path(at);
          // Absent is recorded too, so that one first made while the approval waits is a change.
          inputs[at] ??= sha(canonical(null));
        }
      }
    },
    "look outputs": async () => {
      for (const at of outputs("look")) {
        if (at === "film.json") lookInFilm();
        else await path(at);
      }
    },
    "styleframes outputs": async () => {
      for (const at of outputs("styleframes")) await path(at);
    },
    "source list": () => {
      const sources = listed();
      if (sources) inputs["the source list"] = sha(canonical(sources));
    },
    "source files": async () => {
      for (const source of listed() ?? []) {
        if (source.kind === "recording") {
          await file(source.tape);
          if (source.take !== undefined) await asset(source.take);
        } else {
          await file(source.words);
          await asset(source.take);
        }
      }
    },
    music: async () => {
      const spec = json();
      if (!spec) return;
      const music = spec.sound?.music;
      inputs["the music"] = sha(canonical(music ?? null));
      for (const id of music ? [music.asset, ...(music.stems ?? [])] : []) await asset(id);
    },
    "beat videos": () => videos("beats"),
    "film videos": () => videos("film"),
  };
  const row = approvalRests(stages, stage);
  if (row) for (const input of row) await read[input]();
  else {
    for (const at of outputs(stage)) {
      if (at === "film.json") lookInFilm();
      else await path(at);
    }
  }
  const reader = AREAS_READ_BY[stage];
  if (reader) areas(reader);
  for (const at of UNTIL_APPROVED[stage] ?? []) await file(at);
  return inputs;
}
