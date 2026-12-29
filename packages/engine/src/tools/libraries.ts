/**
 * The film libraries that the user installed: one folder of the engine home, whose `node_modules`
 * each new film gets a copy of. A copy shares the disk's blocks where the disk can copy on write,
 * and is never a hard link: a change in one film reaches neither the folder nor another film, and
 * a page's copy takes every file.
 */
import { cpSync, existsSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { TOOLS } from "@framevise/spec";
import { librariesFolder } from "../client/paths.ts";

/**
 * Why the libraries in `folder` are not ready: "" where none are there, a sentence where some are
 * and they are not the listed ones, undefined where all are. npm writes `.package-lock.json` last,
 * so an install that was cut off is not ready.
 */
export function librariesFault(folder: string): string | undefined {
  const modules = join(folder, "node_modules");
  if (!existsSync(join(modules, ".package-lock.json"))) return "";
  const parts = TOOLS.find((t) => t.id === "film-tools")?.parts ?? [];
  for (const { name, version } of parts) {
    let found: unknown;
    try {
      found = JSON.parse(readFileSync(join(modules, name, "package.json"), "utf8")).version;
    } catch {
      return `${name} is not there.`;
    }
    if (found !== version) return `${name} is ${found} there, and ${version} is wanted.`;
  }
  return undefined;
}

/** Gives the film in `dir` its own copy, when the libraries are ready; a half copy is removed. */
export function copyLibraries(home: string, dir: string): void {
  const folder = librariesFolder(home);
  if (librariesFault(folder) !== undefined) return;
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
