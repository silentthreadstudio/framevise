/**
 * The film registry (`films.json` in the engine home): the film folders the engine serves, each
 * with its stage graph. The engine re-reads it when a request names a film it has not loaded; a
 * film's slug comes from its own `film.json` `id`. For v0 the stage graph lives here; it moves
 * into the film folder once the engine's film loader exists.
 */
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { isAbsolute, join, resolve } from "node:path";
import { ProcessDefinition } from "@framevise/spec";
import { engineHome, enginePaths } from "./paths.ts";

export interface RegistryEntry {
  /** The film folder, stored absolute. */
  dir: string;
  /** The film's stage graph and mode. */
  definition: ProcessDefinition;
}

/** The file's shape: `{ "films": RegistryEntry[] }`. */
export interface Registry {
  films: RegistryEntry[];
}

/**
 * Replaces the registry with `entries`, each definition parsed with the spec's schema first. The
 * file is written whole (mode 0600) and renamed into place, so the engine never reads half of it.
 * A stale temp file at its name is removed first (a symlink is unlinked, never followed), then
 * the temp file is created exclusively, so anything planted there meanwhile refuses the write
 * instead of being written through.
 */
export function writeRegistry(
  entries: readonly { dir: string; definition: unknown }[],
  home: string = engineHome(),
): void {
  const registry: Registry = {
    films: entries.map((e) => ({
      dir: resolve(e.dir),
      definition: ProcessDefinition.parse(e.definition),
    })),
  };
  const { registry: file } = enginePaths(home);
  mkdirSync(home, { recursive: true, mode: 0o700 });
  const tmp = `${file}.${process.pid}.tmp`;
  rmSync(tmp, { force: true });
  try {
    writeFileSync(tmp, `${JSON.stringify(registry, null, 2)}\n`, { mode: 0o600, flag: "wx" });
  } catch (e) {
    if ((e as { code?: unknown }).code === "EEXIST") {
      throw new Error(`the registry's temp file ${tmp} appeared meanwhile; nothing was written`);
    }
    rmSync(tmp, { force: true });
    throw e;
  }
  try {
    renameSync(tmp, file);
  } catch (e) {
    rmSync(tmp, { force: true });
    throw e;
  }
}

/**
 * The registry's entries as stored, each checked for its shape (an absolute dir, as the engine's
 * loader requires, and a valid definition); none when the file is absent. A symlink that leads
 * nowhere is refused, since the registry it named may only have moved.
 */
function readEntries(file: string): { dir: string; definition: unknown }[] {
  if (!existsSync(file)) {
    if (isSymlink(file)) {
      throw new Error(`the film registry ${file} is a symlink that leads nowhere`);
    }
    return [];
  }
  let raw: { films?: unknown } | null;
  try {
    raw = JSON.parse(readFileSync(file, "utf8"));
  } catch (e) {
    throw new Error(`the film registry ${file} cannot be read: ${(e as Error).message}`);
  }
  if (!Array.isArray(raw?.films)) throw new Error(`the film registry ${file} has no films list`);
  for (const [i, entry] of raw.films.entries()) {
    const e = entry as { dir?: unknown; definition?: unknown } | null;
    if (
      typeof e !== "object" ||
      e === null ||
      typeof e.dir !== "string" ||
      !isAbsolute(e.dir) ||
      !ProcessDefinition.safeParse(e.definition).success
    ) {
      throw new Error(
        `the film registry ${file} has a bad entry, films[${i}]: each needs an absolute dir and a ` +
          "valid definition",
      );
    }
  }
  return raw.films as { dir: string; definition: unknown }[];
}

/**
 * Whether `path` is a symlink; false when nothing (or nothing readable) is there. The engine's
 * registry reader (api/films.ts) uses it too, so both refuse a dangling registry alike.
 */
export function isSymlink(path: string): boolean {
  try {
    return lstatSync(path).isSymbolicLink();
  } catch {
    return false;
  }
}

/** The `id` in a folder's `film.json`, or undefined when it has none to read. */
function filmId(dir: string): unknown {
  try {
    return (JSON.parse(readFileSync(join(dir, "film.json"), "utf8")) as { id?: unknown } | null)
      ?.id;
  } catch {
    return undefined;
  }
}

/**
 * The registered folder whose `film.json` id is `id`, if any. The engine serves one film per id
 * (a second one is refused when it loads), so a writer checks this before adding a film.
 */
export function registeredWithId(id: string, home: string = engineHome()): string | undefined {
  return readEntries(enginePaths(home).registry).find((f) => filmId(f.dir) === id)?.dir;
}

/** The registered film folders, as stored. */
export function registeredDirs(home: string = engineHome()): string[] {
  return readEntries(enginePaths(home).registry).map((f) => resolve(f.dir));
}

/**
 * Adds one film to the registry, keeping every entry already there. Refuses a folder registered
 * already, and a film whose `film.json` id another registered folder holds. Written whole and
 * renamed into place, like `writeRegistry`.
 */
export function registerFilm(
  entry: { dir: string; definition: unknown },
  home: string = engineHome(),
): void {
  const films = readEntries(enginePaths(home).registry);
  const dir = resolve(entry.dir);
  if (films.some((f) => resolve(f.dir) === dir)) throw new Error(`${dir} is registered already`);
  const id = filmId(dir);
  const other = typeof id === "string" ? films.find((f) => filmId(f.dir) === id) : undefined;
  if (other) throw new Error(`film id ${String(id)} is registered already, at ${other.dir}`);
  writeRegistry([...films, { dir, definition: entry.definition }], home);
}

/** Removes `dir` from the registry; a folder not in it leaves the registry as it is. */
export function unregisterFilm(dir: string, home: string = engineHome()): void {
  const films = readEntries(enginePaths(home).registry);
  const kept = films.filter((f) => resolve(f.dir) !== resolve(dir));
  if (kept.length !== films.length) writeRegistry(kept, home);
}
