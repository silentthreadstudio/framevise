/**
 * The folder of the film libraries: what stands in it, and what keeps it whole while an install
 * adds to it. The engine and `framevise tools install` both go through here, one at a time.
 */
import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { TOOLS, type ToolFile, type ToolPart } from "@framevise/spec";

/** What npm's file says; undefined where it is not there or not whole. */
function read(file: string): unknown {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return undefined;
  }
}

/** A version in one of npm's files; undefined where the file is not there or says none. */
function versionIn(file: string, of: (json: unknown) => unknown): string | undefined {
  try {
    const version = of(read(file));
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

/**
 * Puts the packages of `files`, unpacked in `from`, into `folder` beside what is there, and writes
 * down what npm would: a later `npm install` there goes on from it, and `librariesIn` reads it.
 */
export function placeLibraries(from: string, files: readonly ToolFile[], folder: string): void {
  const list = join(folder, "node_modules", ".package-lock.json");
  const had = (read(list) ?? {}) as { packages?: Record<string, unknown> };
  const packages = { ...had.packages };
  const own = join(folder, "package.json");
  const project = (read(own) ?? {}) as { dependencies?: Record<string, string> };
  const dependencies = { ...project.dependencies };
  rmSync(list, { force: true });
  // Of what npm had resolved, which the packages are no longer.
  rmSync(join(folder, "package-lock.json"), { force: true });
  for (const { to = "", url, sum, part } of files) {
    const about = (read(join(from, to, "package.json")) ?? {}) as {
      version?: string;
      dependencies?: Record<string, string>;
    };
    const { version, dependencies: needs } = about;
    if (version === undefined) throw new Error(`${to} was fetched and is no library.`);
    rmSync(join(folder, to), { recursive: true, force: true });
    mkdirSync(dirname(join(folder, to)), { recursive: true });
    renameSync(join(from, to), join(folder, to));
    // With what it needs: npm takes out what nothing needs.
    packages[to] = {
      ...{ version, resolved: url, integrity: sum },
      ...(needs ? { dependencies: needs } : {}),
    };
    if (part && to === `node_modules/${part}`) dependencies[part] = version;
  }
  writeFileSync(own, `${JSON.stringify({ ...project, dependencies }, null, 2)}\n`);
  // Last, as npm does: what it names is finished.
  const lock = { name: "libraries", lockfileVersion: 3, requires: true, packages };
  writeFileSync(list, `${JSON.stringify(lock, null, 2)}\n`);
}

/**
 * What was in the folder before an install, whole; a copy that is being made or removed; and the
 * process that installs.
 */
const before = (folder: string) => `${folder}.before`;
const partial = (folder: string) => `${folder}.partial`;
const by = (folder: string) => `${folder}.by`;

/** Whether another process that still runs is installing into `folder`. */
function heldByAnother(folder: string): boolean {
  let pid: number;
  try {
    pid = Number(readFileSync(by(folder), "utf8"));
  } catch {
    return false;
  }
  if (!Number.isInteger(pid) || pid <= 0 || pid === process.pid) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    // It runs, and is another user's.
    return (e as { code?: string }).code === "EPERM";
  }
}

function restore(folder: string): void {
  if (!existsSync(before(folder))) return;
  rmSync(folder, { recursive: true, force: true });
  renameSync(before(folder), folder);
}

/**
 * Keeps what is in `folder` beside it while an install changes it. The copy has its name only while
 * it is whole, so one that was left behind can always be put back. Throws while another process
 * installs there.
 */
export function keepLibraries(folder: string): void {
  if (heldByAnother(folder)) {
    throw new Error("The film libraries are being installed in another window: one at a time.");
  }
  mkdirSync(folder, { recursive: true });
  writeFileSync(by(folder), String(process.pid));
  restore(folder);
  rmSync(partial(folder), { recursive: true, force: true });
  cpSync(folder, partial(folder), { recursive: true });
  renameSync(partial(folder), before(folder));
}

/** The install went well: what was kept is not needed. */
export function dropKept(folder: string): void {
  if (heldByAnother(folder)) return;
  if (existsSync(before(folder))) renameSync(before(folder), partial(folder));
  rmSync(partial(folder), { recursive: true, force: true });
  rmSync(by(folder), { force: true });
}

/** Puts back what was kept: after an install that ended badly, or one that nobody ended. */
export function putBack(folder: string): void {
  if (heldByAnother(folder)) return;
  restore(folder);
  rmSync(partial(folder), { recursive: true, force: true });
  rmSync(by(folder), { force: true });
}
