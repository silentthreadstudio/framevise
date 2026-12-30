/**
 * Where the files framevise brings lie. From a source checkout that is the checkout; the compiled
 * program lies in `bin/` of a folder that also holds `steps/` and `workers/audio/`.
 */
import { randomUUID } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/** The version of the command, the engine and the app: said here and nowhere else. */
export const VERSION = "0.1.0";

/** Whether this is the compiled program: Bun keeps the code of one under this name. */
export const BUILT = import.meta.url.includes("/$bunfs/");

/** The folder that holds `steps/` and `workers/`. The command may be called through a link. */
export const SHIPPED = BUILT
  ? resolve(dirname(realpathSync(process.execPath)), "..")
  : resolve(fileURLToPath(new URL("../../../../", import.meta.url)));

/**
 * The folder the audio tools run from. `uv` keeps their packages in a `.venv` beside them, which
 * would break the signature of an app that holds them and be lost with its next version, so the
 * compiled program lays them out in the engine home and brings that copy up to date here.
 */
export function audioTools(home: string): string {
  const shipped = join(SHIPPED, "workers", "audio");
  if (!BUILT) return shipped;
  const own = join(home, "audio");
  // A program that was moved away from its folder still starts, and says what is missing when asked.
  if (existsSync(shipped)) layOut(shipped, own);
  return own;
}

/**
 * Makes `to` hold the files of `from`, and leaves what others put there: the `.venv` beside them and
 * Python's caches. A file is compared by its bytes, so no version has to be kept, and is put in
 * its place whole: the command and the engine may do this at the same moment, or read it.
 */
export function layOut(from: string, to: string): void {
  const put = (folder: string) => {
    const shipped = readdirSync(join(from, folder), { withFileTypes: true });
    mkdirSync(join(to, folder), { recursive: true, mode: 0o700 });
    for (const entry of shipped) {
      const path = join(folder, entry.name);
      if (entry.isDirectory()) {
        put(path);
        continue;
      }
      const bytes = readFileSync(join(from, path));
      if (holds(join(to, path), bytes)) continue;
      // At the top, where nothing is cleared: another start may be clearing the folder below.
      const fresh = join(to, `.new-${randomUUID()}`);
      try {
        writeFileSync(fresh, bytes);
        renameSync(fresh, join(to, path));
      } finally {
        rmSync(fresh, { force: true });
      }
    }
    if (folder === "") return;
    // A module an earlier version brought could still be imported.
    const names = new Set(shipped.map(({ name }) => name));
    for (const left of readdirSync(join(to, folder), { withFileTypes: true })) {
      if (left.isDirectory() || names.has(left.name)) continue;
      rmSync(join(to, folder, left.name), { force: true });
    }
  };
  put("");
}

function holds(path: string, bytes: Buffer): boolean {
  try {
    return readFileSync(path).equals(bytes);
  } catch {
    return false;
  }
}
