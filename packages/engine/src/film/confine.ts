/**
 * Confinement on real paths. A lexical check (`resolve`, `relative`) is fooled by a symlinked
 * folder or parent, so the importer compares real paths: the lab's, and the target's (or, for a
 * target not made yet, its nearest existing ancestor's). They come from `realpathSync.native`,
 * which also gives each name its letter case on disk; Node's JS `realpathSync` keeps the case it
 * was given, so `HASHMAP` and `hashmap` would compare as two folders on a case-insensitive
 * volume. Every file read or copied out of the lab must be a regular file, not a symlink, whose
 * real path is still inside the lab (or the lab repo, for the shared sounds), and is read from
 * the descriptor that was checked (`openSource`).
 */
import {
  closeSync,
  constants,
  existsSync,
  fstatSync,
  lstatSync,
  openSync,
  realpathSync,
  type Stats,
  statSync,
} from "node:fs";
import { basename, dirname, isAbsolute, join, relative, sep } from "node:path";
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

/** A file opened to be read out of the lab: its descriptor, what it fstats as, and its real path. */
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
 * with no other hard link, since a hard link cannot be told from the file outside the lab it may
 * share (O_NONBLOCK keeps a FIFO from hanging the open). O_NOFOLLOW guards only the last name, so a
 * folder swapped for a symlink between the real-path check and the open would be followed:
 * after the open, the path is resolved again and must still reach, inside `root`, the very file
 * the descriptor holds (same device and inode). The caller reads from this descriptor and closes
 * it, so the file checked is the file read, however the lab changes meanwhile.
 */
export function openSource(root: string, abs: string): Source | { why: string } {
  const real = confined(root, abs);
  if (typeof real !== "string") return real;
  let fd: number;
  try {
    fd = openSync(real, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  } catch (e) {
    if (codeOf(e) === "ELOOP") return { why: "is a symlink, and the import copies no symlink" };
    if (absent(e)) return { why: "does not exist" };
    return { why: `cannot be read (${String(codeOf(e))})` };
  }
  const stat = fstatSync(fd);
  const why = !stat.isFile()
    ? "is not a file"
    : stat.nlink > 1
      ? "has other hard links, and the import copies no hard-linked file"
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
