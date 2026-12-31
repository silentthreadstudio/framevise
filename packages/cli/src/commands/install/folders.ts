/**
 * What framevise keeps in the engine home about where it was set up: `folders.json`, every folder,
 * which `uninstall --everything` reads since one without a film is named nowhere else; and
 * `start.json`, its own folder and the program that `framevise` opens.
 */
import { mkdirSync, readFileSync, realpathSync, renameSync, writeFileSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { Host, InstallRecord } from "@framevise/spec";

export const FOLDERS_FILE = "folders.json";
export const START_FILE = "start.json";

/** The folders written down, those that are gone among them; none where the file cannot be read. */
export function notedFolders(home: string): string[] {
  try {
    const { folders } = JSON.parse(readFileSync(join(home, FOLDERS_FILE), "utf8")) as {
      folders?: unknown;
    };
    if (!Array.isArray(folders)) return [];
    return folders.filter((dir): dir is string => typeof dir === "string" && isAbsolute(dir));
  } catch {
    return [];
  }
}

/** Writes `project` down. An install that went well stays one where this cannot be written. */
export function noteFolder(home: string, project: string): void {
  try {
    const dir = realpathSync(project);
    const folders = notedFolders(home);
    if (folders.includes(dir)) return;
    write(home, FOLDERS_FILE, { folders: [...folders, dir] });
  } catch {}
}

function write(home: string, name: string, value: object): void {
  mkdirSync(home, { recursive: true, mode: 0o700 });
  const file = join(home, name);
  const fresh = `${file}.${process.pid}.tmp`;
  writeFileSync(fresh, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
  renameSync(fresh, file);
}

export interface Start {
  /** The folder of framevise's own. */
  folder?: string;
  /** The program that `framevise` opens. */
  with?: Host;
}

/** What was chosen; a value that cannot be read counts as none. */
export function chosen(home: string): Start {
  try {
    const kept = JSON.parse(readFileSync(join(home, START_FILE), "utf8")) as Record<
      string,
      unknown
    >;
    const { folder } = kept;
    const host = Host.safeParse(kept.with).data;
    return {
      ...(typeof folder === "string" && isAbsolute(folder) ? { folder } : {}),
      ...(host ? { with: host } : {}),
    };
  } catch {
    return {};
  }
}

/** Keeps a choice; one that cannot be written is asked for again. */
export function choose(home: string, choice: Start): void {
  try {
    write(home, START_FILE, { ...chosen(home), ...choice });
  } catch {}
}

/** framevise's own folder, there or not: the one that was chosen, else `~/Framevise`. */
export const ownFolder = (home: string, person: string): string =>
  chosen(home).folder ?? join(person, "Framevise");

/** The programs `dir` is set up for; none where there is no record that can be read. */
export function setUpFor(dir: string, scope: InstallRecord["scope"] = "project"): Host[] {
  try {
    const json = JSON.parse(readFileSync(join(dir, ".fv", "install.json"), "utf8"));
    const record = InstallRecord.parse(json);
    return record.scope === scope ? (Object.keys(record.hosts) as Host[]) : [];
  } catch {
    return [];
  }
}

const real = (dir: string) => {
  try {
    return realpathSync(dir);
  } catch {
    return dir;
  }
};

/**
 * framevise's own folder where it is set up. `~/Framevise` counts without a choice when it was set up
 * with this engine home, as the app does it.
 */
export function ownSetUp(home: string, person: string): string | undefined {
  const dir = ownFolder(home, person);
  const known = chosen(home).folder !== undefined || notedFolders(home).includes(real(dir));
  return known && setUpFor(dir).length > 0 ? dir : undefined;
}
