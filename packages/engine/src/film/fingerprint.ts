/**
 * The film folder as it stands, by content: what a check report compares to tell whether it was
 * made on this film. It reads every file but the ones left out below, so a touch, a re-save or a
 * copy of the folder changes nothing, and any byte, name, new or removed file does. A file that
 * may not be read counts by its size, times and inode, which any write to it changes.
 */
import { createHash } from "node:crypto";
import {
  type BigIntStats,
  closeSync,
  existsSync,
  lstatSync,
  openSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  readSync,
  realpathSync,
  statSync,
} from "node:fs";
import { join, posix } from "node:path";
import { inside } from "./confine.ts";

/** Where a film keeps its deliverables. */
export const DELIVERABLE_RENDERS = "film/renders";

/** Finder's own files, which no film is made of. */
const FINDERS = /^(\.DS_Store$|\._)/;
/** What does not count, by its path in the folder; so neither do the places of renders. */
const LEFT_OUT = [
  /^critique\/checks\.json$/, // the report itself
  /^manifest\.jsonl$/, // the engine's record of the files, which count where they are
  /^decisions\/[^/]+\.json$/, // the engine's record of the gates
  /^notes\/[^/]+\.json$/, // the engine's record of the notes
  /^\.fv$/, // the frames of renders
  /(^|\/)\.git(\/|$)/, // version control's record of the film, not the film
  /(^|\/)(\.[^/]*\.sw[a-p]|\.#[^/]*|\.[^/]*~)$/, // an editor's swap files, which have dot names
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
const NOT_AN_INPUT = /^(critique|decisions|notes|node_modules)(\/|$)|(^|\/)\.(?!hyperframes(\/|$))/;
/** A file whose text can have a picture drawn. */
const DRAWS = /\.(html?|css|[cm]?[jt]sx?|svg|json)$/i;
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

/** A file's SHA-256, read in pieces: a recording may be larger than a buffer can hold. */
function read(path: string): string {
  const hash = createHash("sha256");
  const chunk = Buffer.allocUnsafe(1 << 20);
  const fd = openSync(path, "r");
  try {
    for (let n = readSync(fd, chunk); n > 0; n = readSync(fd, chunk)) {
      hash.update(chunk.subarray(0, n));
    }
    return hash.digest("hex");
  } finally {
    closeSync(fd);
  }
}

const identity = (s: BigIntStats) => `${s.ino}:${s.size}:${s.mtimeNs}:${s.ctimeNs}`;

/** Whether a file call failed because the engine may not read what is there. */
export function unreadable(e: unknown): boolean {
  const { code } = (e ?? {}) as NodeJS.ErrnoException;
  return code === "EACCES" || code === "EPERM";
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
    ({ beats } = JSON.parse(readFileSync(join(root, "film.json"), "utf8")));
  } catch {}
  const places = new Set([DELIVERABLE_RENDERS]);
  for (const ref of Array.isArray(beats) ? beats : []) {
    const dir = (ref as { dir?: unknown } | null)?.dir;
    if (typeof dir === "string") places.add(posix.join(dir, "renders"));
  }
  return places;
}

/** Whether a file's text names something under `folder/`; one that may not be read may. */
function names(file: string, folder: "styleframes" | "critique"): boolean {
  // In data, only a path says so: each word alone is also the name of a stage.
  const data = /\.json$/i.test(file);
  const named = new RegExp(data ? `${folder}(\\\\?/|%2f)` : folder, "i");
  return allowed(
    () => named.test(readFileSync(file, "utf8")),
    () => true,
  );
}

/**
 * A file's text as a name in it may be read, raw and with its URL escapes undone; undefined when it
 * may not be read, and so may name anything.
 */
function spelled(file: string): string | undefined {
  return allowed(
    () => {
      const raw = readFileSync(file, "utf8");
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
 * The backups a file of `sources` names, or that one so named does, in the order they came. Names
 * are matched in any letter case, as a volume that ignores it would draw them.
 */
function namedBackups<T extends { path: string; full: string }>(
  backups: readonly T[],
  sources: readonly string[],
): T[] {
  if (backups.length === 0) return [];
  const texts = sources.map(spelled);
  const found = new Set<T>();
  for (let i = 0; i < texts.length; i++) {
    for (const backup of backups) {
      const name = posix.basename(backup.path).normalize("NFC").toLowerCase();
      if (found.has(backup) || !(texts[i]?.includes(name) ?? true)) continue;
      found.add(backup);
      texts.push(spelled(backup.full));
    }
  }
  return backups.filter((b) => found.has(b));
}

/** A file's digest, kept in `digests` for as long as it keeps its size, times and inode. */
export function fileDigest(path: string, digests: Map<string, string> = new Map()): string {
  const key = `${path}\0${identity(statSync(path, { bigint: true }))}`;
  const known = digests.get(key) ?? read(path);
  digests.set(key, known);
  return known;
}

export function filmState(dir: string, digests: Map<string, string> = new Map()): FilmState {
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
  const backups: { path: string; full: string; file: BigIntStats; entry?: BigIntStats }[] = [];
  const aged = (path: string, s: BigIntStats) => {
    if (STYLEFRAMES.test(path)) stills.push([path, s]);
    else if (!NOT_AN_INPUT.test(path) && !MADE.has(path)) {
      newer(path, s);
      if (s.isFile() && DRAWS.test(path)) drawing.push(path);
    }
  };
  const add = (path: string, what: string) => {
    seen.set(path, what);
    hash.update(`${JSON.stringify([path, what])}\n`);
  };
  /** `made` is inside a place of renders; `held` the linked folders walked to get here. */
  const walk = (folder: string, made: boolean, held: ReadonlySet<string>) => {
    const own = () => statSync(join(root, folder), { bigint: true });
    const names = allowed(
      () => readdirSync(join(root, folder)).sort(),
      () => {
        add(folder, `unreadable folder ${identity(own())}`);
        return [];
      },
    );
    for (const name of names) {
      if (FINDERS.test(name)) continue;
      const path = folder ? `${folder}/${name}` : name;
      const renders = made || places.has(path);
      if (!renders && LEFT_OUT.some((out) => out.test(path))) continue;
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
        if (renders) seen.set(path, identity(target));
        else if (REVIEW.test(path)) reviews.push([path, target]);
        else {
          const digest = allowed(() => fileDigest(full, digests), closed(target));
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
        walk(path, renders, link === undefined ? held : new Set([...held, real]));
      }
    }
  };
  walk("", false, new Set());
  const sources = drawing.map((path) => join(root, path));
  for (const { path, full, file, entry } of namedBackups(backups, sources)) {
    if (entry) {
      add(`${path} ->`, readlinkSync(full));
      aged(path, entry);
    }
    add(
      path,
      allowed(
        () => fileDigest(full, digests),
        () => `unreadable ${identity(file)}`,
      ),
    );
    aged(path, file);
  }
  const drawn = (folder: "styleframes" | "critique") =>
    drawing.some((path) => names(join(root, path), folder));
  if (reviews.length > 0 && drawn("critique")) {
    for (const [path, s] of reviews) {
      const file = join(root, path);
      add(
        path,
        allowed(
          () => fileDigest(file, digests),
          () => `unreadable ${identity(s)}`,
        ),
      );
    }
  }
  if (stills.length > 0 && drawn("styleframes")) {
    for (const [path, s] of stills) newer(path, s);
  }
  return { fingerprint: hash.digest("hex"), seen, newest };
}
