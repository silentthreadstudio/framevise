/**
 * The folders framevise was set up in: `folders.json` in the engine home. `uninstall --everything`
 * reads it, since a folder without a film is named nowhere else.
 */
import { mkdirSync, readFileSync, realpathSync, renameSync, writeFileSync } from "node:fs";
import { isAbsolute, join } from "node:path";

export const FOLDERS_FILE = "folders.json";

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
    mkdirSync(home, { recursive: true, mode: 0o700 });
    const file = join(home, FOLDERS_FILE);
    const fresh = `${file}.${process.pid}.tmp`;
    const text = `${JSON.stringify({ folders: [...folders, dir] }, null, 2)}\n`;
    writeFileSync(fresh, text, { mode: 0o600 });
    renameSync(fresh, file);
  } catch {}
}
