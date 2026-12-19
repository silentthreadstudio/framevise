/**
 * Confinement on real paths. A lexical check (`resolve`, `relative`) is fooled by a symlinked
 * folder or parent, so the importer compares real paths: the lab's, and the target's (or, for a
 * target not made yet, its nearest existing ancestor's). Every file read or copied out of the lab
 * must be a regular file, not a symlink, whose real path is still inside the lab (or the lab
 * repo, for the shared sounds).
 */
import { existsSync, lstatSync, realpathSync, statSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, sep } from "node:path";
import { RefusalError } from "../process/index.ts";

const refuse = (message: string) => new RefusalError({ error: "validation", message });

/** The error code of a failed file call. */
const codeOf = (e: unknown) => (e as { code?: unknown }).code;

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
 */
export function realTarget(path: string): string {
  let there = true;
  try {
    lstatSync(path);
  } catch (e) {
    if (!absent(e)) throw e;
    there = false;
  }
  if (there) {
    try {
      return realpathSync(path);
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

/**
 * Why `abs` may not be read out of `root` (a real path), or undefined when it may: it must exist
 * as a regular file, not be a symlink, and resolve inside `root`.
 */
export function refusedSource(root: string, abs: string): string | undefined {
  let stat: ReturnType<typeof lstatSync>;
  try {
    stat = lstatSync(abs);
  } catch {
    return "does not exist";
  }
  if (stat.isSymbolicLink()) return "is a symlink, and the import copies no symlink";
  if (!stat.isFile()) return "is not a file";
  if (!inside(root, realpathSync(abs))) return `resolves outside ${root}`;
  return undefined;
}
