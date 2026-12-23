/**
 * The files an engine puts in its home, so that it later removes those and no others: the home can
 * be deleted by hand under a running engine, and a second one then puts its own files at the same
 * paths. Each file is made under a name no one else has, noted, and renamed into place.
 */
import { randomBytes } from "node:crypto";
import { lstatSync, readdirSync, readFileSync, renameSync, rmSync } from "node:fs";
import { lstat, readFile } from "node:fs/promises";
import { join } from "node:path";

/** What stands at an owned file's path; `unknown` when the disk does not say. */
export type Seen = "ours" | "gone" | "another" | "unknown";

export interface Owned {
  readonly path: string;
  /** Removes the file unless its path now holds another one, or none. */
  remove(): void;
  /** Looks without blocking: a disk that is slow to wake holds up this look and nothing else. */
  look(): Promise<Seen>;
}

/**
 * A new private name in `home`. No longer than `engine.sock`, since a socket's path has a small
 * limit.
 */
export function newName(home: string): string {
  return join(home, `.${randomBytes(4).toString("hex")}`);
}

/** The names `newName` gives. */
const PRIVATE = /^\.[0-9a-f]{8}$/;

/**
 * Removes the files a killed start left under such a name in `home`: plain files and sockets only,
 * so that no folder or link is touched. Only the journal's holder makes them, so call it holding
 * the journal, before making one: none is then in use. One that cannot be removed does not stop the
 * others; its error is thrown after them.
 */
export function clearLeft(home: string): void {
  const failed: unknown[] = [];
  for (const entry of readdirSync(home, { withFileTypes: true })) {
    if (PRIVATE.test(entry.name) && (entry.isFile() || entry.isSocket())) {
      try {
        rmSync(join(home, entry.name), { force: true });
      } catch (e) {
        failed.push(e);
      }
    }
  }
  if (failed.length > 0) throw failed[0];
}

/**
 * Moves the file just made at `made` to `path`, replacing what is there, and notes it as ours. A
 * plain file is ours only while it holds what it held here: an older version writes its lock and
 * token over the ones it finds, which stay the same files.
 */
export function place(made: string, path: string): Owned {
  const at = lstatSync(made, { bigint: true });
  const ours = identity(at);
  const written = at.isFile() ? readFileSync(made) : undefined;
  renameSync(made, path);
  return {
    path,
    // Looking and removing are two calls: a file put here between them is removed all the same.
    remove() {
      const now = lstatSync(path, { bigint: true, throwIfNoEntry: false });
      if (!now || identity(now) !== ours) return;
      if (written && !readFileSync(path).equals(written)) return;
      rmSync(path, { force: true });
    },
    async look() {
      try {
        if (identity(await lstat(path, { bigint: true })) !== ours) return "another";
        if (written && !(await readFile(path)).equals(written)) return "another";
        return "ours";
      } catch (e) {
        const { code } = e as NodeJS.ErrnoException;
        return code === "ENOENT" || code === "ENOTDIR" ? "gone" : "unknown";
      }
    },
  };
}

/**
 * Which file this is: its birth time too, since a freed inode number can be given again. Not its
 * device number, which a disk can change when it is mounted again.
 */
function identity(at: { ino: bigint; birthtimeNs: bigint }): string {
  return `${at.ino}:${at.birthtimeNs}`;
}
