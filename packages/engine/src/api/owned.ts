/**
 * The files an engine puts in its home, so that it later removes those and no others: the home can
 * be deleted by hand under a running engine, and a second one then puts its own files at the same
 * paths. Each file is made under a name no one else has, noted, and renamed into place.
 */
import { randomBytes } from "node:crypto";
import { lstatSync, readdirSync, renameSync, rmSync } from "node:fs";
import { join } from "node:path";

export interface Owned {
  /** Removes the file unless its path now holds another one, or none. */
  remove(): void;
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

/** Moves the file just made at `made` to `path`, replacing what is there, and notes it as ours. */
export function place(made: string, path: string): Owned {
  const ours = identity(made);
  renameSync(made, path);
  return {
    // Looking and removing are two calls: a file put here between them is removed all the same.
    remove() {
      if (identity(path) === ours) rmSync(path, { force: true });
    },
  };
}

/** Which file is at `path`: its birth time too, since a freed inode number can be given again. */
function identity(path: string): string | undefined {
  const at = lstatSync(path, { bigint: true, throwIfNoEntry: false });
  return at && `${at.dev}:${at.ino}:${at.birthtimeNs}`;
}
