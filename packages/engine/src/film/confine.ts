/**
 * Confinement on real paths. A lexical check (`resolve`, `relative`) is fooled by a symlinked
 * folder or parent, so real paths are compared: the folder's, and the target's (or, for a target
 * not made yet, its nearest existing ancestor's). They come from `realpathSync.native`, which also
 * gives each name its letter case on disk; Node's JS `realpathSync` keeps the case it was given, so
 * `DEMO` and `demo` would compare as two folders on a case-insensitive volume. Every file read from
 * a film must be a regular file, not a symlink, whose real path is still inside the folder, and is
 * read from the descriptor that was checked (`openSource`).
 *
 * Every write, rename and delete in a film folder goes to the path `filmPath` gives, so that no
 * link that came with the film, or arrived in it since, leads one anywhere else.
 */
import {
  closeSync,
  constants,
  existsSync,
  fstatSync,
  lstatSync,
  openSync,
  readdirSync,
  realpathSync,
  rmdirSync,
  rmSync,
  type Stats,
  statSync,
} from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { RefusalError } from "../process/index.ts";

const refuse = (message: string) => new RefusalError({ error: "validation", message });

/** The error code of a failed file call. */
export const codeOf = (e: unknown) => (e as { code?: unknown }).code;

/** Whether an `lstat` failed because nothing is at the path (or an ancestor is not a folder). */
const absent = (e: unknown) => codeOf(e) === "ENOENT" || codeOf(e) === "ENOTDIR";

/** Whether `path` lies strictly inside `root` (both already real or both lexical). */
export function inside(root: string, path: string): boolean {
  const r = relative(root, path);
  return r !== "" && r !== ".." && !r.startsWith(`..${sep}`) && !isAbsolute(r);
}

/**
 * The real path of `path`, or of its nearest existing ancestor with the rest appended. An entry
 * counts as there when `lstat` sees it, so a symlink to nothing (which `existsSync` calls absent)
 * is refused rather than written through, and the nearest existing ancestor must be a folder.
 * A folder on the way that cannot be searched (EACCES) is refused by name.
 */
export function realTarget(path: string): string {
  let there = true;
  try {
    lstatSync(path);
  } catch (e) {
    if (!absent(e)) {
      // The folder holding `path` cannot be searched; a folder above it may be the first that can't.
      const parent = dirname(path);
      if (parent !== path) realTarget(parent);
      throw refuse(`${parent} cannot be searched (${String(codeOf(e))})`);
    }
    there = false;
  }
  if (there) {
    try {
      return realpathSync.native(path);
    } catch {
      throw refuse(`${path} is a symlink that leads nowhere`);
    }
  }
  const parent = dirname(path);
  if (parent === path) return path;
  const real = realTarget(parent);
  if (existsSync(real) && !statSync(real).isDirectory()) throw refuse(`${parent} is not a folder`);
  return join(real, basename(path));
}

/** A file opened to be read: its descriptor, what it fstats as, and its real path. */
export interface Source {
  fd: number;
  stat: Stats;
  /** Where it was opened: its folder's real path and its own name. */
  real: string;
}

/**
 * Opens `abs` to be read out of `root` (a real path), or says why it may not be read. Its folder's
 * real path must lie inside `root`; the file itself is opened with O_NOFOLLOW, so a symlink at its
 * name fails to open instead of being followed; and the descriptor must fstat as a regular file
 * with no other hard link, since a hard link cannot be told from the file outside `root` it may
 * share (O_NONBLOCK keeps a FIFO from hanging the open). O_NOFOLLOW guards only the last name, so a
 * folder swapped for a symlink between the real-path check and the open would be followed: after
 * the open, the path is resolved again and must still reach, inside `root`, the very file the
 * descriptor holds (same device and inode). The caller reads from this descriptor and closes it, so
 * the file checked is the file read, however the folder changes meanwhile.
 */
export function openSource(root: string, abs: string): Source | { why: string } {
  const real = confined(root, abs);
  if (typeof real !== "string") return real;
  let fd: number;
  try {
    fd = openSync(real, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  } catch (e) {
    if (codeOf(e) === "ELOOP") return { why: "is a symlink, and framevise reads no symlink" };
    if (absent(e)) return { why: "does not exist" };
    return { why: `cannot be read (${String(codeOf(e))})` };
  }
  const stat = fstatSync(fd);
  const why = !stat.isFile()
    ? "is not a file"
    : stat.nlink > 1
      ? "has other hard links, and framevise reads no hard-linked file"
      : changed(root, abs, stat);
  if (why) {
    closeSync(fd);
    return { why };
  }
  return { fd, stat, real };
}

/** The real path of `abs` (its folder's real path and its own name) if it lies inside `root`. */
function confined(root: string, abs: string): string | { why: string } {
  let folder: string;
  try {
    folder = realpathSync.native(dirname(abs));
  } catch {
    return { why: "does not exist" };
  }
  const real = join(folder, basename(abs));
  return inside(root, real) ? real : { why: `resolves outside ${root}` };
}

/** Why `abs` no longer reaches the opened file `stat` inside `root`, if it does not. */
function changed(root: string, abs: string, stat: Stats): string | undefined {
  const real = confined(root, abs);
  if (typeof real !== "string") return real.why;
  try {
    const now = lstatSync(real);
    if (now.dev === stat.dev && now.ino === stat.ino) return undefined;
  } catch {}
  return "changed while it was opened";
}

/**
 * The path to write, replace or delete for `path`, relative to the film folder `dir`: under the
 * film's own real folder (`dir` may itself be reached through a link), whether made yet or not.
 * Each name on the way that exists is looked at, the last one too, and a link is refused. With
 * `insideLinks`, for a folder handed to a renderer, a link that stays inside the film is followed.
 * With `linkItself`, for a delete, a last name that is a link is given as it is, so only the link
 * goes and its target stays.
 *
 * The answer holds only until the next call: ask again right before each write, rename or delete,
 * and after anything awaited. A program that swaps a folder for a link between the answer and that
 * call already has the user's rights, and is not guarded against.
 */
export function filmPath(
  dir: string,
  path: string,
  { insideLinks = false, linkItself = false } = {},
): string {
  const root = realTarget(dir);
  const names = path.split(sep).join("/").split("/");
  if (isAbsolute(path) || names.includes("..")) {
    throw refuse(`${path} is not in the film folder ${root}, so framevise writes nothing there`);
  }
  let at = root;
  for (const [i, name] of names.entries()) {
    // `at` holds no link, so joining to it cannot leave the film.
    at = join(at, name);
    let stat: Stats;
    try {
      stat = lstatSync(at);
    } catch (e) {
      // Nothing is there, so no link is: it, and what is below it, is made as plain folders.
      if (absent(e)) continue;
      throw refuse(`${dirname(at)} cannot be searched (${String(codeOf(e))})`);
    }
    if (!stat.isSymbolicLink() || (linkItself && i === names.length - 1)) continue;
    at = throughLink(root, at, insideLinks);
  }
  return at;
}

/**
 * The absolute `path` as `filmPath` takes it: relative to the film folder, whether it is spelled
 * from `dir` or from the folder's real path. One in neither starts with `..`, which is refused.
 */
export function filmRelative(dir: string, path: string): string {
  const spelled = relative(resolve(dir), path);
  const outside = spelled === ".." || spelled.startsWith(`..${sep}`);
  return outside ? relative(realTarget(dir), path) : spelled;
}

/** Where the link at `at` leads, when it may be followed; else the refusal that names it. */
function throughLink(root: string, at: string, insideLinks: boolean): string {
  let real: string | undefined;
  try {
    real = realpathSync.native(at);
  } catch {}
  if (insideLinks && real !== undefined && (real === root || inside(root, real))) return real;
  const why = insideLinks
    ? "is a link that leads outside the film, so framevise writes and deletes nothing there"
    : "is a link; framevise writes and deletes nothing through it";
  throw refuse(`${at} ${why}: remove the link`);
}

/**
 * Removes a film folder that could not be finished: the folder and those above it that its mkdir
 * made (`made`, the topmost), or only the folder's contents if it was there before. A made folder
 * above is removed only while it is empty, since something else may have been written into it
 * meanwhile. A folder that has become a link is refused; a link inside it is removed, never
 * followed.
 */
export function discardFolder({ dir, made }: { dir: string; made: string | undefined }): void {
  const own = () => filmPath(dirname(dir), basename(dir));
  if (made === undefined) {
    for (const name of readdirSync(own())) {
      rmSync(join(own(), name), { recursive: true, force: true });
    }
    return;
  }
  rmSync(own(), { recursive: true, force: true });
  for (let up = dirname(dir); up === made || inside(made, up); up = dirname(up)) {
    try {
      rmdirSync(up);
    } catch {
      return;
    }
  }
}
