/**
 * Reading a film folder (plan § 3.1). Every path a film names is relative to its folder and is read
 * as written: a `~`, a leading space or a `%2e` is part of the name, never expanded, trimmed or
 * decoded. A path must pass the spec's `FilePath` (no NUL or other control character, no `..`, not
 * absolute), and the file it reaches, symlinks followed, must still lie inside the folder. It is
 * opened without waiting and read from the descriptor that was checked: a regular file with no
 * other hard link, as the media route takes it, and `film.json`, the styleframe plan and
 * `concept.json` no larger than `RECORD_MAX_BYTES`.
 */
import { closeSync, lstatSync, readFileSync, realpathSync, statSync } from "node:fs";
import { isAbsolute, join, posix, relative, sep } from "node:path";
import {
  Beat,
  beatPlays,
  FilePath,
  Film,
  filmSources,
  type RecordingSource,
  SOURCES_OF_A_KIND_MAX,
  shortName,
  type VoiceSource,
  validateFilm,
} from "@framevise/spec";
import { fileFault, RECORD_MAX_BYTES, readAtMost } from "../client/registry.ts";
import {
  keptLength,
  measureSounds,
  parseTake,
  parseWords,
  TAKE_FILES,
  type Take,
  type TakeFile,
  takeSeconds,
  type Word,
  wordMark,
} from "../cues/index.ts";
import { readManifest } from "../manifest/write.ts";
import { RefusalError } from "../process/index.ts";
import { openSource } from "./confine.ts";

/**
 * The files held to `RECORD_MAX_BYTES`: those the engine reads with nobody asking for work, as the
 * room lists the films (`film.json`) and opens one (the other two). What reads them on a command,
 * such as `submit`, holds them to it too.
 */
const CAPPED = new Set(["film.json", "styleframes/plan.json", "concept.json"]);

/** A film folder that passed `validateFilm`: the film, its beats, words and takes. */
export interface FilmFolder {
  /** The folder's real path. */
  dir: string;
  film: Film;
  /** Each beat's `beat.json`, keyed by beat id; empty for a one-composition film. */
  beats: Record<string, Beat>;
  /** Each voice's words, naming a source but `voice`; empty for a film with no voice. */
  words: Word[];
  /** Each recording's take by source id, for those that name one. */
  takes?: Record<string, Take>;
  /** The voices played whose take has a file and no length that can be read. */
  unmeasured?: { source: string; path: string; why: string }[];
}

const refuse = (message: string) => new RefusalError({ error: "validation", message });

/**
 * A refusal whose reason may be gone with the file as it is: a permission, a race, a full
 * descriptor table. Nothing may remember it.
 */
export class PassingRefusal extends RefusalError {}

/** `message` without the path it says a link leads to: no path but the film's own reaches the room. */
export const withoutPath = (message: string) =>
  message.replace(/, to [\s\S]*$/, "; replace the link with a copy of the file");

/** The real path of the film folder, or `not_found`. */
function realDir(dir: string): string {
  try {
    return realpathSync(dir);
  } catch {
    throw new RefusalError({ error: "not_found", message: `no film folder at ${dir}` });
  }
}

/** The file at `path` inside the film folder `dir`, opened; refuses any path that leaves it. */
function openFilmFile(dir: string, path: string) {
  if (path.includes("\0")) throw refuse(`${JSON.stringify(path)} holds a NUL byte`);
  const parsed = FilePath.safeParse(path);
  if (!parsed.success) {
    const why = parsed.error.issues[0]?.message ?? "is not valid";
    throw refuse(`${JSON.stringify(path)} is not a file path inside the film folder: ${why}`);
  }
  const root = realpathSync.native(realDir(dir));
  let real: string;
  try {
    real = realpathSync.native(join(root, path));
  } catch {
    throw new RefusalError({ error: "not_found", message: `no file ${path} in ${root}` });
  }
  const inside = relative(root, real);
  if (inside === "" || inside === ".." || inside.startsWith(`..${sep}`) || isAbsolute(inside)) {
    throw refuse(`${path} resolves outside the film folder, to ${real}`);
  }
  const source = openSource(root, real);
  if ("why" in source) {
    const fault = faultAt(real);
    if (fault) throw refuse(`${path} ${fault}`);
    throw new PassingRefusal({ error: "validation", message: `${path} ${source.why}` });
  }
  return source;
}

/** The bytes of the file at `path` inside the film folder `dir`; refuses any path that leaves it. */
export function readFilmFile(dir: string, path: string, max?: number): Buffer {
  const source = openFilmFile(dir, path);
  try {
    const most = max ?? (CAPPED.has(path) ? RECORD_MAX_BYTES : undefined);
    if (most === undefined) return readFileSync(source.fd);
    const bytes = readAtMost(source.fd, most);
    if (bytes) return bytes;
    throw refuse(
      `${path} is larger than ${most / 2 ** 20} MiB, the most the engine reads; make it smaller`,
    );
  } finally {
    closeSync(source.fd);
  }
}

/**
 * Why nothing could be reached at `path` of the folder `dir`, and what to do: nothing is there, the
 * engine may not look, or a link there leads nowhere (to a missing file, or round in a circle).
 */
export function whyNotFound(dir: string, path: string): string {
  const denied = (e: unknown) =>
    ["EACCES", "EPERM"].includes(String((e as { code?: unknown }).code));
  const forbidden = `${path} may not be read; allow the engine to read the folder and the file`;
  const at = join(dir, path);
  try {
    lstatSync(at);
  } catch (e) {
    return denied(e) ? forbidden : `${path} is missing; put it back`;
  }
  try {
    statSync(at);
  } catch (e) {
    if (!denied(e)) return `${path} is a link that leads nowhere; replace it with the file`;
  }
  return forbidden;
}

/** What is wrong with the file at `real` itself, in the words an owner can act on. */
function faultAt(real: string): string | undefined {
  try {
    return fileFault(statSync(real));
  } catch {
    return undefined;
  }
}

/** The JSON at `path` inside the film folder. */
export function readFilmJson(dir: string, path: string, max?: number): unknown {
  const text = readFilmFile(dir, path, max).toString("utf8");
  try {
    return JSON.parse(text);
  } catch {
    throw refuse(`${path} is not JSON`);
  }
}

/** The JSON at `path`, or undefined when there is no such file. */
function optionalJson(dir: string, path: string): unknown {
  try {
    return readFilmJson(dir, path);
  } catch (e) {
    if (e instanceof RefusalError && e.body.error === "not_found") return undefined;
    throw e;
  }
}

/** A recording's take, from the files its manifest row lists, each bounded. */
function readTake(dir: string, { id, take }: RecordingSource & { take: string }): Take {
  const name = `source "${shortName(id)}"`;
  const row = readManifest(dir).find((r) => r.id === take);
  if (!row) {
    throw refuse(`${name}: manifest.jsonl has no asset "${shortName(take)}", its take: record it`);
  }
  const files: string[] = [];
  const read = (file: TakeFile): unknown => {
    const path = row.files.find((f) => posix.basename(f.path) === file)?.path;
    if (path === undefined) {
      throw refuse(`${name}: its take "${shortName(take)}" lists no ${file}: record it again`);
    }
    files.push(path);
    return readFilmJson(dir, path, TAKE_FILES[file]);
  };
  const raw = {
    "frames.json": read("frames.json"),
    "events.json": read("events.json"),
    "meta.json": read("meta.json"),
  };
  try {
    return { ...parseTake(raw), files };
  } catch (e) {
    throw refuse(`${name}: ${e instanceof Error ? e.message : String(e)}: record it again`);
  }
}

/** The take file of each voice a beat plays; a voice with none is left to the mix, which refuses it. */
function voiceTakes(dir: string, film: Film | undefined): { source: string; path: string }[] {
  if (!film || !("beats" in film)) return [];
  const played = new Set(film.beats.flatMap((b) => beatPlays(b).map((p) => p.source)));
  const voices = filmSources(film)
    .filter((s): s is VoiceSource => s.kind === "voice" && played.has(s.id))
    .slice(0, SOURCES_OF_A_KIND_MAX);
  if (voices.length === 0) return [];
  let rows: ReturnType<typeof readManifest>;
  try {
    rows = readManifest(dir);
  } catch (e) {
    if (e instanceof RefusalError) return [];
    throw e;
  }
  return voices.flatMap(({ id, take }) => {
    const path = rows.find((r) => r.id === take)?.files[0]?.path;
    return path === undefined ? [] : [{ source: id, path }];
  });
}

/** How long each of those takes runs, as far as it is kept; the others are listed, not guessed. */
function voiceLengths(dir: string, film: Film | undefined) {
  const lengths: Record<string, number> = {};
  const unmeasured: NonNullable<FilmFolder["unmeasured"]> = [];
  for (const { source, path } of voiceTakes(dir, film)) {
    const found = keptLength(join(dir, path));
    if ("seconds" in found) lengths[source] = found.seconds;
    else unmeasured.push({ source, path, why: found.why });
  }
  return { lengths, unmeasured };
}

/**
 * Measures the takes of the voices the film at `dir` plays, those not yet measured, without
 * holding the engine: call it before a `readFilm` that is to judge where the pieces end. It never
 * refuses: what is wrong with the film is for the read to say.
 */
export async function measureTakes(dir: string, budget?: number): Promise<void> {
  let root: string;
  let takes: { path: string }[];
  try {
    root = realDir(dir);
    takes = voiceTakes(root, Film.safeParse(readFilmJson(root, "film.json")).data);
  } catch (e) {
    if (e instanceof RefusalError) return;
    throw e;
  }
  const files = new Map(takes.map(({ path }) => [join(root, path), path]));
  const may = (file: string) => closeSync(openFilmFile(root, files.get(file) as string).fd);
  await measureSounds([...files.keys()], may, budget);
}

/** A key sound whose asset the manifest does not list would be found out only by a mix. */
function unknownSounds(dir: string, beats: Readonly<Record<string, Beat>>): void {
  const asked = Object.entries(beats).flatMap(([beat, b]) =>
    Object.entries(b.takeSounds ?? {}).flatMap(([kind, s]) =>
      s ? [{ beat, kind, asset: s.asset }] : [],
    ),
  );
  if (asked.length === 0) return;
  const listed = new Set(readManifest(dir).map((r) => r.id));
  const misses = asked
    .filter((s) => !listed.has(s.asset))
    .map((s) => ({
      message:
        `beat "${shortName(s.beat)}" takeSounds.${s.kind}: manifest.jsonl has no asset ` +
        `"${shortName(s.asset)}": add it, or correct the name`,
    }));
  if (misses.length === 0) return;
  const message = `the film names key sounds it does not have: fix each miss`;
  throw new RefusalError({ error: "validation", message, misses });
}

/**
 * Reads and validates the film at `dir`: `film.json`, each declared beat's `beat.json`, the
 * voices' words and the recordings' takes, checked with `validateFilm`. Any issue refuses the film, listing them all.
 * Callers take what they need from the validated film, its runner pins (`film.runners`) included.
 */
export function readFilm(dir: string): FilmFolder {
  const root = realDir(dir);
  const raw = readFilmJson(root, "film.json") as Record<string, unknown> | null;
  const beats: Record<string, unknown> = {};
  for (const ref of Array.isArray(raw?.beats) ? raw.beats : []) {
    const { id, dir: beatDir } = (ref ?? {}) as { id?: unknown; dir?: unknown };
    if (typeof id !== "string" || typeof beatDir !== "string") continue;
    const beat = optionalJson(root, `${beatDir.replace(/\/?$/, "/")}beat.json`);
    if (beat !== undefined) beats[id] = beat;
  }
  const parsed = Film.safeParse(raw);
  const listed = parsed.success ? filmSources(parsed.data) : [];
  const words: Word[] = [];
  for (const voice of listed.filter((s) => s.kind === "voice").slice(0, SOURCES_OF_A_KIND_MAX)) {
    try {
      const own = parseWords(readFilmJson(root, voice.words));
      for (const word of own) {
        words.push(voice.id === "voice" ? word : { ...word, source: voice.id });
      }
    } catch (e) {
      if (e instanceof RefusalError) throw e;
      throw refuse(`${voice.words}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  const takes: Record<string, Take> = {};
  for (const s of listed.filter((s) => s.kind === "recording").slice(0, SOURCES_OF_A_KIND_MAX)) {
    if (s.take !== undefined) takes[s.id] = readTake(root, { ...s, take: s.take });
  }
  const marks = words.flatMap((w) => [`${wordMark(w)}.start`, `${wordMark(w)}.end`]);
  for (const [id, take] of Object.entries(takes)) {
    for (const event of take.events) marks.push(`${id}:${event.id}`);
  }
  const voiced = voiceLengths(root, parsed.success ? parsed.data : undefined);
  const lengths = {
    ...voiced.lengths,
    ...Object.fromEntries(Object.entries(takes).map(([id, take]) => [id, takeSeconds(take)])),
  };
  const issues = validateFilm({ film: raw, beats, marks }, lengths);
  if (issues.length > 0) {
    throw new RefusalError({
      error: "validation",
      message: `the film at ${root} is not valid`,
      misses: issues.map((i) => ({ message: `${i.file}${i.path} (${i.rule}): ${i.message}` })),
    });
  }
  const parsedBeats = Object.fromEntries(
    Object.entries(beats).map(([id, b]) => [id, Beat.parse(b)]),
  );
  unknownSounds(root, parsedBeats);
  return {
    dir: root,
    film: Film.parse(raw),
    beats: parsedBeats,
    words,
    takes,
    unmeasured: voiced.unmeasured,
  };
}
