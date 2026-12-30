/**
 * The film libraries that the user installed: one folder of the engine home, whose `node_modules`
 * each new film gets a copy of. A copy shares the disk's blocks where the disk can copy on write,
 * and is never a hard link: a change in one film reaches neither the folder nor another film, and
 * a page's copy takes every file.
 */
import { cpSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync } from "node:fs";
import { join } from "node:path";
import { TOOLS, type ToolPart } from "@framevise/spec";
import { librariesFolder } from "../client/paths.ts";

/** A version in one of npm's files; undefined where the file is not there or says none. */
function versionIn(file: string, of: (json: unknown) => unknown): string | undefined {
  try {
    const version = of(JSON.parse(readFileSync(file, "utf8")));
    return typeof version === "string" && version ? version : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The libraries of the list as they stand in `folder`. npm writes `.package-lock.json` last and
 * names there what it finished, so one that was cut off is missing, whatever lies in its folder.
 */
export function librariesIn(folder: string): ToolPart[] {
  const modules = join(folder, "node_modules");
  const parts = TOOLS.find((t) => t.id === "film-tools")?.parts ?? [];
  return parts.map((part) => {
    const finished = versionIn(
      join(modules, ".package-lock.json"),
      (lock) =>
        (lock as { packages?: Record<string, { version?: string }> }).packages?.[
          `node_modules/${part.name}`
        ]?.version,
    );
    const found = versionIn(
      join(modules, part.name, "package.json"),
      (json) => (json as { version?: string }).version,
    );
    if (!found || found !== finished) return { ...part, state: "missing" };
    return found === part.version
      ? { ...part, state: "ready" }
      : { ...part, state: "other", found };
  });
}

/**
 * Why the libraries are not ready: "" where none are there, a sentence where some are and they are
 * not all the listed ones, undefined where all are.
 */
export function librariesFault(parts: readonly ToolPart[]): string | undefined {
  const missing = parts.filter(({ state }) => state === "missing");
  const others = parts.filter(({ state }) => state === "other");
  if (missing.length + others.length === 0) return undefined;
  if (missing.length === parts.length) return "";
  return [
    ...others.map(
      ({ name, version, found }) => `${name} is ${found} there, and ${version} is wanted.`,
    ),
    ...(missing.length > 0
      ? [`${missing.length} of ${parts.length} ${missing.length === 1 ? "is" : "are"} not there.`]
      : []),
  ].join(" ");
}

/** What was in the folder before an install, whole; and a copy that is being made or removed. */
const before = (folder: string) => `${folder}.before`;
const partial = (folder: string) => `${folder}.partial`;

/**
 * Keeps what is in `folder` beside it while an install changes it. The copy has its name only while
 * it is whole, so one that an engine left behind can always be put back.
 */
export function keepLibraries(folder: string): void {
  rmSync(partial(folder), { recursive: true, force: true });
  mkdirSync(folder, { recursive: true });
  cpSync(folder, partial(folder), { recursive: true });
  renameSync(partial(folder), before(folder));
}

/** The install went well: what was kept is not needed. */
export function dropKept(folder: string): void {
  if (existsSync(before(folder))) renameSync(before(folder), partial(folder));
  rmSync(partial(folder), { recursive: true, force: true });
}

/** Puts back what was kept: after an install that ended badly, or one that an engine did not end. */
export function putBack(folder: string): void {
  if (!existsSync(before(folder))) return;
  rmSync(folder, { recursive: true, force: true });
  renameSync(before(folder), folder);
}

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
