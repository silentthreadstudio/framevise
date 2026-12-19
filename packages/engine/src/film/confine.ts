/**
 * Confinement on real paths. A lexical check (`resolve`, `relative`) is fooled by a symlinked
 * folder or parent, so the importer compares real paths: the lab's, and the target's (or, for a
 * target not made yet, its nearest existing ancestor's). Every file read or copied out of the lab
 * must be a regular file, not a symlink, whose real path is still inside the lab (or the lab
 * repo, for the shared sounds).
 */
import { existsSync, lstatSync, realpathSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, sep } from "node:path";

/** Whether `path` lies strictly inside `root` (both already real or both lexical). */
export function inside(root: string, path: string): boolean {
  const r = relative(root, path);
  return r !== "" && r !== ".." && !r.startsWith(`..${sep}`) && !isAbsolute(r);
}

/** The real path of `path`, or of its nearest existing ancestor with the rest appended. */
export function realTarget(path: string): string {
  if (existsSync(path)) return realpathSync(path);
  const parent = dirname(path);
  if (parent === path) return path;
  return join(realTarget(parent), basename(path));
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
