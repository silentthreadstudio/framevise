/**
 * Reading a film folder (plan § 3.1). Every path a film names is relative to its folder and is read
 * as written: a `~`, a leading space or a `%2e` is part of the name, never expanded, trimmed or
 * decoded. A path must pass the spec's `FilePath` (no NUL or other control character, no `..`, not
 * absolute), and the file it reaches, symlinks followed, must still lie inside the folder.
 */
import { readFileSync, realpathSync, statSync } from "node:fs";
import { isAbsolute, join, relative, sep } from "node:path";
import { Beat, FilePath, Film, validateFilm } from "@framevise/spec";
import { parseWords, type Word } from "../cues/index.ts";
import { RefusalError } from "../process/index.ts";

/** A film folder that passed `validateFilm`: the film, its beats and the voice driver's words. */
export interface FilmFolder {
  /** The folder's real path. */
  dir: string;
  film: Film;
  /** Each beat's `beat.json`, keyed by beat id; empty for a one-composition film. */
  beats: Record<string, Beat>;
  /** The voice driver's words; empty for any other driver. */
  words: Word[];
}

const refuse = (message: string) => new RefusalError({ error: "validation", message });

/** The real path of the film folder, or `not_found`. */
function realDir(dir: string): string {
  try {
    return realpathSync(dir);
  } catch {
    throw new RefusalError({ error: "not_found", message: `no film folder at ${dir}` });
  }
}

/** The bytes of the file at `path` inside the film folder `dir`; refuses any path that leaves it. */
export function readFilmFile(dir: string, path: string): Buffer {
  if (path.includes("\0")) throw refuse(`${JSON.stringify(path)} holds a NUL byte`);
  const parsed = FilePath.safeParse(path);
  if (!parsed.success) {
    const why = parsed.error.issues[0]?.message ?? "is not valid";
    throw refuse(`${JSON.stringify(path)} is not a file path inside the film folder: ${why}`);
  }
  const root = realDir(dir);
  let real: string;
  try {
    real = realpathSync(join(root, path));
  } catch {
    throw new RefusalError({ error: "not_found", message: `no file ${path} in ${root}` });
  }
  const inside = relative(root, real);
  if (inside === "" || inside === ".." || inside.startsWith(`..${sep}`) || isAbsolute(inside)) {
    throw refuse(`${path} resolves outside the film folder, to ${real}`);
  }
  if (!statSync(real).isFile()) throw refuse(`${path} is not a file`);
  return readFileSync(real);
}

/** The JSON at `path` inside the film folder. */
export function readFilmJson(dir: string, path: string): unknown {
  const text = readFilmFile(dir, path).toString("utf8");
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

/**
 * Reads and validates the film at `dir`: `film.json`, each declared beat's `beat.json` and the
 * voice driver's words, checked with `validateFilm`. Any issue refuses the film, listing them all.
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
  const driver = (raw?.timeline as { driver?: { kind?: unknown; words?: unknown } } | undefined)
    ?.driver;
  let words: Word[] = [];
  if (driver?.kind === "voice" && typeof driver.words === "string") {
    try {
      words = parseWords(readFilmJson(root, driver.words));
    } catch (e) {
      if (e instanceof RefusalError) throw e;
      throw refuse(`${driver.words}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  const marks = words.flatMap((w) => [`voice:${w.id}.start`, `voice:${w.id}.end`]);
  const issues = validateFilm({ film: raw, beats, marks });
  if (issues.length > 0) {
    throw new RefusalError({
      error: "validation",
      message: `the film at ${root} is not valid`,
      misses: issues.map((i) => ({ message: `${i.file}${i.path} (${i.rule}): ${i.message}` })),
    });
  }
  return {
    dir: root,
    film: Film.parse(raw),
    beats: Object.fromEntries(Object.entries(beats).map(([id, b]) => [id, Beat.parse(b)])),
    words,
  };
}
