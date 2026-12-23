/**
 * The inputs of an approval: what the step it approves was made from, and what it showed. They are
 * hashed at the approval and compared with the files as they are later, so an approval stands
 * through a redo exactly when nothing it rests on changed (D32, D66). This table is the one list.
 */
import { createHash } from "node:crypto";
import { readdirSync, realpathSync, statSync } from "node:fs";
import { join, posix } from "node:path";
import { type Film, FilmSource, type FormatId, filmSources, type Stage } from "@framevise/spec";
import { inside } from "../film/confine.ts";
import { DELIVERABLE_RENDERS } from "../film/fingerprint.ts";
import { pictureOf } from "../film/made.ts";
import { type Digests, fileDigest, identity, Moved, PASSES, parts } from "../film/picture.ts";
import { readFilm, readFilmJson } from "../film/read.ts";
import type { Journal } from "../journal/index.ts";
import { readManifest } from "../manifest/index.ts";
import { soundOf } from "../media/sound.ts";
import type { Inputs } from "./record.ts";
import { RefusalError } from "./refusal.ts";

export { changedInputs, type Inputs, recordedInputs } from "./record.ts";

type Input =
  | "idea.md"
  | "concept.json"
  /** The files a step leaves: what its stage `expects`; of `film.json` only what the look writes. */
  | "research outputs"
  | "look outputs"
  | "styleframes outputs"
  | "source list"
  | "source files"
  | "music"
  /** Each beat's own video, by its bytes. */
  | "beat videos"
  /** The finished film's videos, by their bytes and by what they would be made from today. */
  | "film videos";

/**
 * By step, what its approval rests on. `script` is the grey film: no cue, beat length or page of
 * it counts (D128). A step not listed rests on its own outputs.
 */
export const APPROVAL_INPUTS: Record<string, readonly Input[]> = {
  research: ["idea.md", "research outputs"],
  concept: ["research outputs", "concept.json"],
  script: ["concept.json", "source list", "source files", "music"],
  look: ["concept.json", "look outputs"],
  styleframes: ["look outputs", "styleframes outputs"],
  beat: ["look outputs", "styleframes outputs", "beat videos"],
  film: ["look outputs", "film videos"],
};

const sha = (text: string) => createHash("sha256").update(text).digest("hex");

/** JSON with every object's keys in order, so writing the same values again changes nothing. */
const canonical = (value: unknown): string =>
  JSON.stringify(value, (_, v) =>
    v && typeof v === "object" && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1)))
      : v,
  );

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
  const outputs = (id: string) => stages.find((s) => s.id === id)?.expects ?? [];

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
  /** A folder's files, and the list of them, so one added is a change too. */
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
        const to = real(own);
        if (to !== undefined && statSync(to).isDirectory()) walk(own);
        else names.push(own);
      }
    };
    walk(path.replace(/\/$/, ""));
    if (!seen.size) return;
    inputs[path] = sha(canonical(names));
    for (const name of names) await file(name);
  };
  const path = (at: string) => (at.endsWith("/") ? folder(at) : file(at));

  const json = (): Film | undefined => {
    try {
      return readFilmJson(dir, "film.json") as Film;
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
    const sources = filmSources(spec);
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
    for (const format of formats) {
      const video = `${DELIVERABLE_RENDERS}/${spec.id}-${format}.mp4`;
      await file(video);
      if (inputs[video] !== undefined) await madeFrom(format);
    }
  };
  const madeFrom = async (format: FormatId) => {
    try {
      const own = readFilm(dir);
      for (const part of parts(own.film)) {
        const beat = "beats" in own.film ? part.id : undefined;
        inputs[`beat ${part.id} as drawn in ${format}`] = await pictureOf(
          journal,
          film,
          own.film,
          format,
          beat,
          digests,
        );
        if (beat === undefined) break;
      }
      inputs[`the film's sound in ${format}`] = (await soundOf(own, undefined, format)).hash;
    } catch (e) {
      // A film that cannot be drawn leaves these out, which reads as changed.
      if (e instanceof Moved || !(e instanceof RefusalError)) throw e;
    }
  };

  const read: Record<Input, () => Promise<unknown> | unknown> = {
    "idea.md": () => file("idea.md"),
    "concept.json": () => file("concept.json"),
    "research outputs": async () => {
      for (const at of outputs("research")) await path(at);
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
        if (source.kind === "recording") await file(source.tape);
        else {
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
  const row = APPROVAL_INPUTS[stage];
  if (row) for (const input of row) await read[input]();
  else {
    for (const at of outputs(stage)) {
      if (at === "film.json") lookInFilm();
      else await path(at);
    }
  }
  return inputs;
}
