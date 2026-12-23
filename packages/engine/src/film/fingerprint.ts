/**
 * The film folder as it stands, by content: what a check report compares to tell whether it was
 * made on this film. It reads every file but the ones left out below, so a touch, a re-save or a
 * copy of the folder changes nothing, and any byte, name, new or removed file does. A file that
 * may not be read counts by its size, times and inode, which any write to it changes.
 *
 * Only regular files are opened, without waiting, so no pipe or device in a film is read. A film
 * holding more than `FILM_MAX_BYTES` or `FILM_MAX_FILES` is not read to its end (`FilmTooLarge`),
 * and the reading gives way as it goes, so whoever runs it still answers its callers.
 */
import { createHash } from "node:crypto";
import {
  type BigIntStats,
  closeSync,
  constants,
  existsSync,
  fstatSync,
  lstatSync,
  openSync,
  readdirSync,
  readlinkSync,
  readSync,
  realpathSync,
  statSync,
} from "node:fs";
import { join, posix } from "node:path";
import { setImmediate } from "node:timers/promises";
import { RECORD_MAX_BYTES } from "../client/registry.ts";
import { MANIFEST } from "../manifest/index.ts";
import { RefusalError } from "../process/index.ts";
import { inside } from "./confine.ts";

/** The most a film's counted files may hold, and the most any one judged file may, bytes. */
export const FILM_MAX_BYTES = 8 * 2 ** 30;
/** The most files and folders a film may hold; a link to a system folder passes it. */
export const FILM_MAX_FILES = 100_000;
/** The longest text searched for the names it draws; a longer one is taken to name anything. */
export const TEXT_MAX_BYTES = 16 * 2 ** 20;
/**
 * The most text held at once, and the most text times backups searched: past either, every backup
 * counts, which only makes the print stricter.
 */
const TEXTS_MAX = 256 * 2 ** 20;
const SEARCH_MAX = 2 ** 31;
/** How long the engine reads before it lets what waits on it run, ms. */
const TURN_MS = 20;

/** A film too large to be read, and so to be judged. */
export class FilmTooLarge extends Error {
  override name = "FilmTooLarge";
}

/** How a reading of film files goes. */
export interface Reading {
  /**
   * Digests already made, by path, inode, size and times. One is used only while all four are as
   * they were, and kept only when the file held them all the way through its reading. Its owner
   * drops it: `check` makes one for each run.
   */
  digests?: Map<string, string>;
  /** Stops the reading. */
  signal?: AbortSignal | undefined;
  maxBytes?: number | undefined;
  maxFiles?: number | undefined;
}

let turned = 0;

/** Lets waiting requests and timers run, when this has held the engine for `TURN_MS`. */
export async function giveWay(signal?: AbortSignal): Promise<void> {
  signal?.throwIfAborted();
  if (performance.now() - turned < TURN_MS) return;
  await setImmediate();
  turned = performance.now();
  signal?.throwIfAborted();
}

export const gibibytes = (bytes: number) =>
  bytes >= 2 ** 30 ? `${bytes / 2 ** 30} GiB` : `${bytes} bytes`;

const tooLarge = (maxBytes: number) =>
  new FilmTooLarge(
    `the film folder holds more than ${gibibytes(maxBytes)}, the most a check reads: move footage no composition draws out of the folder`,
  );

/** Where a film keeps its deliverables. */
export const DELIVERABLE_RENDERS = "film/renders";
/** Where a film keeps its rough cuts. */
export const ANIMATIC = "film/animatic";
/** Whether a path of the film is in one of `places`, the folders framevise saves videos in. */
export const inPlaces = (path: string, places: readonly string[]) =>
  places.some((place) => path.toLowerCase().startsWith(`${place.toLowerCase()}/`));
/** Where a check's report lies. */
export const CHECKS_REPORT = "critique/checks.json";
/** The files the engine writes under a fixed name: each writer takes its path from here. */
export const ENGINE_WRITES: readonly string[] = [MANIFEST, CHECKS_REPORT];
/** Version control's record of the film. It counts only as far as a file of the film names it. */
const GIT = /(^|\/)\.git(\/|$)/i;
/**
 * What a text must say to name a file of `.git`, the folder and the path in it; undefined for any
 * other file. Its own names, such as `HEAD` and `config`, are words of every page.
 */
export function gitName(path: string): string | undefined {
  const at = GIT.exec(path);
  return at ? `${path.slice(at.index + (at[1]?.length ?? 0))}` : undefined;
}

/** Finder's own files, which no film is made of. */
const FINDERS = /^(\.DS_Store$|\._)/;
/** What does not count, by its path in the folder; so neither do the places of renders. */
const LEFT_OUT = [
  /^critique\/\.checks\.json\.[^/]*\.tmp$/i, // the report while it is written
  /^\.cues\.json\.[^/]*\.tmp$/i, // and the cue table, left behind by an engine that was stopped
  /^decisions\/[^/]+\.json$/i, // the engine's record of the gates
  /^notes\/[^/]+\.json$/i, // the engine's record of the notes
  /^\.fv$/i, // the frames of renders
  /(^|\/)(\.[^/]*\.sw[a-p]|\.#[^/]*|\.[^/]*~)$/i, // an editor's swap files, which have dot names
  // HyperFrames' own state, but the files the pinned CLI lets a composition draw or play.
  /(^|\/)\.hyperframes\/(?!studio-(motion|manual-edits)\.json$|requests(\/|$)|prepared-assets(?!\/downloads)(\/|$))/i,
];
/**
 * An editor's backup file. A renderer draws one like any other file, so it is left out only while
 * no file of the film names it. A folder so named counts as every folder does.
 */
const BACKUP = /(^|\/)(#[^/]*#|[^/]*~)$/;
/** Files that are no input of a render, so never what makes one out of date. */
const MADE = new Set(["cues.json", "sound/stems/voice.wav"]);
/** Folders the same holds for, and dot files and folders but HyperFrames' served state. */
const NOT_AN_INPUT =
  /^(critique|decisions|notes|node_modules)(\/|$)|(^|\/)\.(?!hyperframes(\/|$))/i;
/** A file whose text can have a picture drawn. */
export const DRAWS = /\.(html?|css|[cm]?[jt]sx?|svg|json)$/i;
const STYLEFRAMES = /^styleframes(\/|$)/i;
/** A reviewer's written note: it counts only when the film names the folder. */
const REVIEW = /^critique\/.*\.(md|txt)$/i;
/**
 * Folders whose own times change when something is made in them, beside any that holds its renders:
 * the root (the cue table) and the stem's.
 */
const MADE_IN = /^$|^sound(\/stems)?$/;

export interface FilmState {
  /** One hash over the path and bytes of every file counted, and the target of every link. */
  fingerprint: string;
  /**
   * Every file seen, to tell what changed between two readings: the digest of one that counts, the
   * size, times and inode of a render, which does not.
   */
  seen: Map<string, string>;
  /**
   * The file or folder of the film a render is made from that changed last, by the later of its
   * modified and changed times: a file put there with an old date still counts as new, and one
   * removed changes its folder, unless things are made in that folder (`MADE_IN`).
   */
  newest: { path: string; at: number } | undefined;
}

const identity = (s: BigIntStats) => `${s.ino}:${s.size}:${s.mtimeNs}:${s.ctimeNs}`;

/** Whether a path is a file the engine writes under a fixed name, in any letter case. */
const isEngines = (path: string) => ENGINE_WRITES.includes(path.toLowerCase());

/** Whether a file call failed because the engine may not read what is there. */
export function unreadable(e: unknown): boolean {
  const { code } = (e ?? {}) as NodeJS.ErrnoException;
  return code === "EACCES" || code === "EPERM";
}

/**
 * A file opened to be read without waiting on it. It must be a regular file: one swapped for a
 * pipe or a device since it was looked at is refused, not read.
 */
function open(path: string): number {
  const fd = openSync(path, constants.O_RDONLY | constants.O_NONBLOCK);
  if (fstatSync(fd).isFile()) return fd;
  closeSync(fd);
  throw new RefusalError({
    error: "validation",
    message: `${path} is no longer a file: run framevise check again`,
  });
}

/** A file's SHA-256, read in pieces that give way; no more than `maxBytes` of it. */
async function hashed(path: string, signal: AbortSignal | undefined, maxBytes: number) {
  const hash = createHash("sha256");
  const chunk = Buffer.allocUnsafe(1 << 20);
  const fd = open(path);
  try {
    let length = 0;
    for (let n = readSync(fd, chunk); n > 0; n = readSync(fd, chunk)) {
      length += n;
      // A file may grow while it is read, without end.
      if (length > maxBytes) throw tooLarge(maxBytes);
      hash.update(chunk.subarray(0, n));
      await giveWay(signal);
    }
    return hash.digest("hex");
  } finally {
    closeSync(fd);
  }
}

/** A file's text, or undefined when it holds more than `max` bytes. */
function textOf(path: string, max: number): string | undefined {
  const fd = open(path);
  try {
    const { size } = fstatSync(fd);
    if (size > max) return undefined;
    const bytes = Buffer.allocUnsafe(size);
    let length = 0;
    for (let n = 1; n > 0 && length < size; length += n) {
      n = readSync(fd, bytes, length, size - length, null);
    }
    return bytes.toString("utf8", 0, length);
  } finally {
    closeSync(fd);
  }
}

/** `read`, or `or` when what is there may not be read. */
function allowed<T>(read: () => T, or: () => T): T {
  try {
    return read();
  } catch (e) {
    if (!unreadable(e)) throw e;
    return or();
  }
}

/**
 * The places framevise writes renders to, by their exact paths: the deliverables' folder and each
 * beat's own. Only these are left out; a folder of any other that is named `renders` counts. A film
 * whose spec cannot be read has no beats here, so theirs count too.
 */
function renderPlaces(root: string): Set<string> {
  let beats: unknown;
  try {
    const file = join(root, "film.json");
    if (statSync(file).isFile()) {
      ({ beats } = JSON.parse(textOf(file, RECORD_MAX_BYTES) ?? "null"));
    }
  } catch {}
  const places = new Set([DELIVERABLE_RENDERS, ANIMATIC]);
  for (const ref of Array.isArray(beats) ? beats : []) {
    const dir = (ref as { dir?: unknown } | null)?.dir;
    if (typeof dir === "string") places.add(posix.join(dir, "renders"));
  }
  // A volume that ignores letter case has one folder under every spelling.
  return new Set([...places].map((place) => place.toLowerCase()));
}

/** Whether a file's text names something under `folder/`; one that cannot be searched may. */
function names(file: string, folder: "styleframes" | "critique"): boolean {
  // In data, only a path says so: each word alone is also the name of a stage.
  const data = /\.json$/i.test(file);
  const named = new RegExp(data ? `${folder}(\\\\?/|%2f)` : folder, "i");
  return allowed(
    () => {
      const text = textOf(file, TEXT_MAX_BYTES);
      return text === undefined || named.test(text);
    },
    () => true,
  );
}

/**
 * A file's text as a name in it may be read, raw and with its URL escapes undone; undefined when it
 * may not be read or is too long to search, and so may name anything.
 */
function spelled(file: string): string | undefined {
  return allowed(
    () => {
      const raw = textOf(file, TEXT_MAX_BYTES);
      if (raw === undefined) return undefined;
      const plain = raw.replace(/(%[0-9a-f]{2})+/gi, (escapes) => {
        try {
          return decodeURIComponent(escapes);
        } catch {
          return escapes;
        }
      });
      return `${raw}\n${plain}`.normalize("NFC").toLowerCase();
    },
    () => undefined,
  );
}

/**
 * The files of `backups` that a file of `sources` names, or that one so named does, in the order
 * they came: a file is named by its `name`, else by its own. So are told the files that count only
 * once named: backups, what framevise saved as a video, and what `.git` holds. Names
 * are matched in any letter case, as a volume that ignores it would draw them. Past `TEXTS_MAX` or
 * `SEARCH_MAX` they are all taken as named.
 */
export async function namedBackups<T extends { path: string; full: string; name?: string }>(
  backups: readonly T[],
  sources: readonly string[],
  signal: AbortSignal | undefined,
): Promise<readonly T[]> {
  if (backups.length === 0) return [];
  const texts: (string | undefined)[] = [];
  let held = 0;
  const take = async (file: string) => {
    const text = spelled(file);
    texts.push(text);
    held += text?.length ?? 0;
    await giveWay(signal);
    return held <= TEXTS_MAX && held * backups.length <= SEARCH_MAX;
  };
  for (const source of sources) {
    if (!(await take(source))) return backups;
  }
  const found = new Set<T>();
  for (let i = 0; i < texts.length; i++) {
    for (const backup of backups) {
      const name = (backup.name ?? posix.basename(backup.path)).normalize("NFC").toLowerCase();
      if (found.has(backup) || !(texts[i]?.includes(name) ?? true)) continue;
      found.add(backup);
      if (!(await take(backup.full))) return backups;
    }
    await giveWay(signal);
  }
  return backups.filter((b) => found.has(b));
}

/**
 * A file's digest, kept in `digests` while it keeps its inode, size and times. One that changed
 * while it was read is not kept.
 */
export async function fileDigest(path: string, reading: Reading = {}): Promise<string> {
  const { digests, signal, maxBytes = FILM_MAX_BYTES } = reading;
  const stat = () => identity(statSync(path, { bigint: true }));
  const before = stat();
  const key = `${path}\0${before}`;
  const known = digests?.get(key);
  if (known !== undefined) return known;
  const digest = await hashed(path, signal, maxBytes);
  if (stat() === before) digests?.set(key, digest);
  return digest;
}
export async function filmState(dir: string, reading: Reading = {}): Promise<FilmState> {
  const { signal, maxBytes = FILM_MAX_BYTES, maxFiles = FILM_MAX_FILES } = reading;
  const kept = { ...reading, digests: reading.digests ?? new Map<string, string>() };
  let entries = 0;
  let bytes = 0;
  /** Counts a file to be read; refuses a film past the limit before reading it. */
  const count = (s: BigIntStats) => {
    bytes += Number(s.size);
    if (bytes > maxBytes) throw tooLarge(maxBytes);
  };
  const root = realpathSync(dir);
  const places = renderPlaces(root);
  const holders = new Set([...places].map((place) => posix.dirname(place)));
  const hash = createHash("sha256");
  const seen = new Map<string, string>();
  let newest: FilmState["newest"];
  const newer = (path: string, s: BigIntStats) => {
    const at = Math.max(Number(s.mtimeNs), Number(s.ctimeNs)) / 1e6;
    if (!newest || at > newest.at) newest = { path, at };
  };
  // Stills are made from the film, so they age a render only when the film draws them.
  const stills: [string, BigIntStats][] = [];
  const reviews: [string, BigIntStats][] = [];
  const drawing: string[] = [];
  /** What counts only once a file of the film names it: `entry` is the link's, for one. */
  const backups: {
    path: string;
    full: string;
    file: BigIntStats;
    entry?: BigIntStats;
    name?: string;
  }[] = [];
  /** The `.git` folders passed over. */
  const gits: string[] = [];
  const aged = (path: string, s: BigIntStats) => {
    if (STYLEFRAMES.test(path)) stills.push([path, s]);
    else if (!NOT_AN_INPUT.test(path) && !MADE.has(path.toLowerCase())) {
      newer(path, s);
      if (s.isFile() && DRAWS.test(path)) drawing.push(path);
    }
  };
  const add = (path: string, what: string) => {
    seen.set(path, what);
    hash.update(`${JSON.stringify([path, what])}\n`);
  };
  /** `made` is inside a place of renders; `held` the linked folders walked to get here. */
  const walk = async (folder: string, made: boolean, held: ReadonlySet<string>) => {
    const own = () => statSync(join(root, folder), { bigint: true });
    const names = allowed(
      () => readdirSync(join(root, folder)).sort(),
      () => {
        add(folder, `unreadable folder ${identity(own())}`);
        return [];
      },
    );
    entries += names.length;
    if (entries > maxFiles) {
      throw new FilmTooLarge(
        `the film folder holds more than ${maxFiles} files and folders, the most a check reads: remove the link or folder that does not belong to the film`,
      );
    }
    for (const name of names) {
      await giveWay(signal);
      if (FINDERS.test(name)) continue;
      const path = folder ? `${folder}/${name}` : name;
      const renders = made || places.has(path.toLowerCase());
      if (!renders && (LEFT_OUT.some((out) => out.test(path)) || isEngines(path))) continue;
      if (!renders && GIT.test(path)) {
        gits.push(path);
        continue;
      }
      const full = join(root, path);
      /** What stands for something that may not be read: what would change with a write to it. */
      const closed = (s: BigIntStats) => () => {
        add(path, `unreadable ${identity(s)}`);
        return undefined;
      };
      const entry = allowed(
        () => lstatSync(full, { bigint: true }),
        () => closed(own())(),
      );
      if (!entry) continue;
      const link = entry.isSymbolicLink() ? readlinkSync(full) : undefined;
      const target =
        link === undefined
          ? entry
          : allowed(() => statSync(full, { bigint: true, throwIfNoEntry: false }), closed(entry));
      if (!renders && target?.isFile() && BACKUP.test(path)) {
        const through = link === undefined ? {} : { entry };
        backups.push({ path, full, file: target, ...through });
        continue;
      }
      if (link !== undefined && !renders) {
        add(`${path} ->`, link);
        aged(path, entry);
      }
      if (target?.isFile()) {
        if (renders) {
          seen.set(path, identity(target));
          backups.push({ path, full, file: target });
        } else if (REVIEW.test(path)) reviews.push([path, target]);
        else {
          count(target);
          const digest = await fileDigest(full, kept).catch((e) => {
            if (!unreadable(e)) throw e;
            return closed(target)();
          });
          if (digest !== undefined) add(path, digest);
          aged(path, target);
        }
      } else if (target?.isDirectory()) {
        const real = realpathSync(full);
        // A link to a folder is followed once, and never to one that holds the film: the renderer
        // draws nothing through a link that leads out of its project (fingerprint.test).
        if (link !== undefined && (held.has(real) || real === root || inside(real, root))) continue;
        const madeIn =
          MADE_IN.test(path) || (holders.has(path) && existsSync(join(full, "renders")));
        if (!renders && !madeIn) aged(path, target);
        await walk(path, renders, link === undefined ? held : new Set([...held, real]));
      }
    }
  };
  await walk("", false, new Set());
  /** The files of a `.git`, as candidates to be named; links in it are passed over. */
  const walkGit = async (path: string) => {
    await giveWay(signal);
    const full = join(root, path);
    const s = allowed(
      () => lstatSync(full, { bigint: true }),
      () => undefined,
    );
    if (s?.isFile()) backups.push({ path, full, file: s, name: gitName(path) as string });
    if (!s?.isDirectory()) return;
    const names = allowed(
      () => readdirSync(full).sort(),
      () => [] as string[],
    );
    entries += names.length;
    if (entries > maxFiles) return;
    for (const name of names) await walkGit(`${path}/${name}`);
  };
  // Walked only when a page speaks of it: a repository holds many files.
  if (drawing.some((path) => spelled(join(root, path))?.includes(".git/") ?? true)) {
    for (const path of gits) await walkGit(path);
  }
  /** A file's digest, or what stands for one that may not be read. */
  const digestOf = async (full: string, s: BigIntStats) => {
    count(s);
    try {
      return await fileDigest(full, kept);
    } catch (e) {
      if (!unreadable(e)) throw e;
      return `unreadable ${identity(s)}`;
    }
  };
  const sources = drawing.map((path) => join(root, path));
  for (const { path, full, file, entry } of await namedBackups(backups, sources, signal)) {
    if (entry) {
      add(`${path} ->`, readlinkSync(full));
      aged(path, entry);
    }
    add(path, await digestOf(full, file));
    aged(path, file);
  }
  const drawn = async (folder: "styleframes" | "critique") => {
    for (const path of drawing) {
      await giveWay(signal);
      if (names(join(root, path), folder)) return true;
    }
    return false;
  };
  if (reviews.length > 0 && (await drawn("critique"))) {
    for (const [path, s] of reviews) add(path, await digestOf(join(root, path), s));
  }
  if (stills.length > 0 && (await drawn("styleframes"))) {
    for (const [path, s] of stills) newer(path, s);
  }
  return { fingerprint: hash.digest("hex"), seen, newest };
}
