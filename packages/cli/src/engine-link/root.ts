/**
 * Where films are and go when nobody names a folder. A helper may call framevise from the folder of
 * a skill it reads, deep in `.claude`: the film belongs beside that folder, where the user finds it.
 */
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, relative, resolve, sep } from "node:path";
import { engineHome } from "@framevise/engine/client";
import { ownFolder, ownSetUp, setUpFor } from "../commands/install/folders.ts";

/**
 * The nearest folder at or above `cwd` that framevise is installed in, else `cwd`, and never one in
 * a hidden folder: then the one that holds it. An install for the whole user counts for no folder.
 */
export function filmsRoot(cwd: string): string {
  const at = resolve(cwd);
  return installedAt(at) ?? besideHidden(at);
}

/**
 * Where a new film goes when nobody names a folder: the folder framevise is installed in, at or above
 * `cwd`, else framevise's own, so that no film lands in another project. Where nothing was ever set
 * up it is `filmsRoot`, for who only tries the command.
 */
export function newFilmRoot(cwd: string, engine: string = engineHome()): string {
  const here = installedAt(resolve(cwd));
  if (here !== undefined) return here;
  const person = homedir();
  const anywhere = setUpFor(person, "user").length > 0 || ownSetUp(engine, person) !== undefined;
  return anywhere ? ownFolder(engine, person) : filmsRoot(cwd);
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
