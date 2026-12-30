/**
 * Where films go when nobody names a folder. A helper may call framevise from the folder of a skill
 * it reads, deep in `.claude`: the film belongs beside that folder, where the user finds it.
 */
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, relative, resolve, sep } from "node:path";

/**
 * The nearest folder at or above `cwd` that framevise is installed in, else `cwd`, and never one in
 * a hidden folder: then the one that holds it. An install for the whole user counts for no folder.
 */
export function filmsRoot(cwd: string): string {
  const at = resolve(cwd);
  return installedAt(at) ?? besideHidden(at);
}

/** Whether `dir` lies in a hidden folder, or is one, below the folder framevise is installed in. */
export function isHidden(dir: string): boolean {
  const at = resolve(dir);
  return hiddenIn(relative(installedAt(at) ?? sep, at)) !== -1;
}

/** The nearest folder at or above `at` that framevise is installed in; the user's home is none. */
export function installedAt(at: string): string | undefined {
  for (let dir = at; ; dir = dirname(dir)) {
    if (dir !== homedir() && existsSync(join(dir, ".fv", "install.json"))) return dir;
    if (dirname(dir) === dir) return undefined;
  }
}

function besideHidden(at: string): string {
  const parts = at.split(sep);
  const first = hiddenIn(at);
  return first === -1 ? at : parts.slice(0, first).join(sep) || sep;
}

function hiddenIn(path: string): number {
  return path.split(sep).findIndex((part) => part.startsWith(".") && part !== "..");
}
