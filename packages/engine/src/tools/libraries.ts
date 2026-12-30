/**
 * The film libraries that the user installed: one folder of the engine home, whose `node_modules`
 * each new film gets a copy of. A copy shares the disk's blocks where the disk can copy on write,
 * and is never a hard link: a change in one film reaches neither the folder nor another film, and
 * a page's copy takes every file.
 */
import { cpSync, rmSync } from "node:fs";
import { join } from "node:path";
import { librariesFault, librariesIn } from "../client/libraries.ts";
import { librariesFolder } from "../client/paths.ts";

/** Gives the film in `dir` its own copy, when the libraries are ready; a half copy is removed. */
export function copyLibraries(home: string, dir: string): void {
  const folder = librariesFolder(home);
  if (librariesFault(librariesIn(folder)) !== undefined) return;
  const to = join(dir, "node_modules");
  try {
    // No option beyond `recursive`: under Bun on a Mac, any of `mode`, `errorOnExist` or
    // `verbatimSymlinks` makes a full copy where this one copies on write.
    cpSync(join(folder, "node_modules"), to, { recursive: true });
  } catch (e) {
    rmSync(to, { recursive: true, force: true });
    throw e;
  }
}
