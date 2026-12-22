/**
 * The film registry (`films.json` in the engine home): the film folders the engine serves, each
 * with its stage graph. The engine re-reads it when a request names a film it has not loaded; a
 * film's slug comes from its own `film.json` `id`. For v0 the stage graph lives here; it moves
 * into the film folder once the engine's film loader exists.
 */
import {
  closeSync,
  constants,
  existsSync,
  fstatSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  readSync,
  realpathSync,
  renameSync,
  rmSync,
  type Stats,
  statSync,
  writeFileSync,
} from "node:fs";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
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

/*
 * How a film's records are read safely. The engine's film reader (film/read.ts) uses the same
 * limit, sentences and bounded read; they live here because a client may import nothing of the
 * engine's outside client/.
 */

/**
 * The most bytes of a `film.json`, a styleframe plan or a `concept.json` the engine reads. A real
 * one is a few KB, and each is parsed and checked while every other request waits.
 */
export const RECORD_MAX_BYTES = 1024 * 1024;

/** The longest sentence about a film that is shown or logged: a film's file can be quoted in it. */
export const SAID_MAX = 300;

/**
 * `text` fit to show or log: a folder's name, or a film's file, may hold escape codes, newlines or
 * marks that turn the text around.
 */
export function printable(text: string): string {
  return text.replace(/[\p{Cc}\p{Bidi_Control}\u2028\u2029]/gu, "?");
}

/** A printable `text` of `SAID_MAX` characters at most. */
export const said = (text: string) => printable(text).slice(0, SAID_MAX);

/** Why what `stat` describes may not be read as a film's file, and what to do; else undefined. */
export function fileFault(stat: Stats): string | undefined {
  if (!stat.isFile()) {
    const kind = stat.isDirectory()
      ? "a folder"
      : stat.isFIFO()
        ? "a named pipe"
        : stat.isSocket()
          ? "a socket"
          : "a device";
    return `is not a file but ${kind}; replace it with an ordinary file`;
  }
  // A hard link cannot be told from the file outside the film it may share.
  return stat.nlink > 1 ? "has other hard links; replace it with a copy" : undefined;
}

/** The bytes of the open file `fd`, or undefined when it holds more than `max`. */
export function readAtMost(fd: number, max: number): Buffer | undefined {
  // One byte over, so a file that grew since it was measured is still caught.
  const bytes = Buffer.allocUnsafe(max + 1);
  let length = 0;
  for (;;) {
    const read = readSync(fd, bytes, length, bytes.length - length, null);
    if (read === 0) return Buffer.from(bytes.subarray(0, length));
    length += read;
    if (length > max) return undefined;
  }
}

/**
 * The `id` in a folder's `film.json`, or why it could not be read; neither when there is no such
 * file. The open does not wait, so a named pipe there holds nobody up. As `openSource` does, the
 * path is resolved again after the open and must still reach, inside the folder, the very file
 * opened: O_NOFOLLOW guards only the last name. `resolved` runs between the first look and the
 * open; a test swaps a folder there.
 */
export function readFilmId(
  dir: string,
  resolved: () => void = () => {},
): { id?: unknown; why?: string } {
  let fd: number | undefined;
  try {
    const root = realpathSync.native(dir);
    const path = join(root, "film.json");
    /** The real path of `film.json`, or undefined when it leaves the folder. */
    const reach = () => {
      const real = realpathSync.native(path);
      const inside = relative(root, real);
      const out = inside === ".." || inside.startsWith(`..${sep}`) || isAbsolute(inside);
      return out ? undefined : real;
    };
    const outside = {
      why: "resolves outside the film folder; replace the link with a copy of the file",
    };
    const real = reach();
    if (!real) return outside;
    resolved();
    try {
      fd = openSync(real, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    } catch (e) {
      // A socket fails to open: say what it is.
      const why = fileFault(statSync(real));
      if (why) return { why };
      throw e;
    }
    const stat = fstatSync(fd);
    const why = fileFault(stat);
    if (why) return { why };
    const again = reach();
    if (!again) return outside;
    const now = lstatSync(again);
    if (now.dev !== stat.dev || now.ino !== stat.ino) return { why: "changed while it was opened" };
    const bytes = readAtMost(fd, RECORD_MAX_BYTES);
    if (!bytes) return { why: "is larger than 1 MiB, the most the engine reads; make it smaller" };
    return { id: (JSON.parse(bytes.toString("utf8")) as { id?: unknown } | null)?.id };
  } catch (e) {
    const code = (e as { code?: unknown }).code;
    if (code === "ENOENT" || code === "ENOTDIR") return {};
    return { why: typeof code === "string" ? `cannot be read (${code})` : "is not JSON" };
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

/** Hears of a registered film whose `film.json` is there and cannot be read. */
export type Warn = (message: string) => void;

const warnOnStderr: Warn = (message) => console.error(`framevise: ${message}`);

/** The `id` in a folder's `film.json`, or undefined; a film that cannot be read is named. */
function filmId(dir: string, warn: Warn): unknown {
  const { id, why } = readFilmId(dir);
  if (why) warn(said(`the registered film at ${dir} has no id to read: film.json ${why}`));
  return id;
}

/**
 * The registered folder whose `film.json` id is `id`, if any. The engine serves one film per id
 * (a second one is refused when it loads), so a writer checks this before adding a film.
 */
export function registeredWithId(
  id: string,
  home: string = engineHome(),
  warn: Warn = warnOnStderr,
): string | undefined {
  return readEntries(enginePaths(home).registry).find((f) => filmId(f.dir, warn) === id)?.dir;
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
  warn: Warn = warnOnStderr,
): void {
  const films = readEntries(enginePaths(home).registry);
  const dir = resolve(entry.dir);
  if (films.some((f) => resolve(f.dir) === dir)) throw new Error(`${dir} is registered already`);
  const id = filmId(dir, warn);
  const other = typeof id === "string" ? films.find((f) => filmId(f.dir, warn) === id) : undefined;
  if (other) throw new Error(`film id ${String(id)} is registered already, at ${other.dir}`);
  writeRegistry([...films, { dir, definition: entry.definition }], home);
}

/** Removes `dir` from the registry; a folder not in it leaves the registry as it is. */
export function unregisterFilm(dir: string, home: string = engineHome()): void {
  const films = readEntries(enginePaths(home).registry);
  const kept = films.filter((f) => resolve(f.dir) !== resolve(dir));
  if (kept.length !== films.length) writeRegistry(kept, home);
}
