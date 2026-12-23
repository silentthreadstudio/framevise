/**
 * The copy of a project that a page is drawn again from. The page's own script can read and send
 * whatever is in it, and a film may come from a stranger: so only what really lies inside the film
 * folder goes in. A file is judged on the descriptor it is then read from, not on its name, so one
 * swapped for a link meanwhile is not copied.
 */
import {
  closeSync,
  existsSync,
  lstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  readSync,
  realpathSync,
  statSync,
  writeSync,
} from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileFault, printable } from "../client/registry.ts";
import { inside, openSource } from "../film/confine.ts";

/** The most a copy takes through the links of a project: each file at its size, 4 kB at least. */
const LINKED_MAX_BYTES = 512 * 2 ** 20;
const CHUNK_BYTES = 2 ** 20;

/** Why a project is not copied: one sentence that names what it found and says what to do. */
export class CopyRefused extends Error {}

/**
 * The film folder a project lies in: the nearest folder, from the project up, with a `film.json`;
 * the project itself where none has one, so that nothing outside it is taken.
 */
function filmOf(project: string): string {
  for (let dir = project; dirname(dir) !== dir; dir = dirname(dir)) {
    if (existsSync(join(dir, "film.json"))) return dir;
  }
  return project;
}

interface Copy {
  /** The film folder's real path. */
  root: string;
  /** What links may still lead to, in bytes. */
  left: number;
  opening: (path: string) => void;
}

/**
 * Copies `project` to `to` with no link in it: what a link points to is copied in its place, so
 * that nothing written in the copy can reach the film. Refuses a link that leads outside the film,
 * nowhere, or back to a folder that holds it; a hard link; anything that is no file or folder; and
 * links that lead to more than `LINKED_MAX_BYTES`. `held` is the real path of the folder the copy
 * is made in, which the copy never enters. `opening` runs between the judging of a file's name and
 * its opening; a test swaps a link there.
 */
export function copyProject(
  project: string,
  to: string,
  held: string,
  opening: (path: string) => void = () => {},
): void {
  const at = resolve(project);
  const film = filmOf(at);
  const copy = { root: realpathSync.native(film), left: LINKED_MAX_BYTES, opening };
  copyEntry(copy, at, relative(film, at), to, [held], false);
}

/** `from` is where it is read, `name` how the film spells it, which is what a refusal says. */
function copyEntry(
  copy: Copy,
  from: string,
  name: string,
  to: string,
  open: readonly string[],
  linked: boolean,
): void {
  const said = printable(name || "the project folder");
  const refuse = (why: string) => new CopyRefused(`${said} ${why}`);
  let through: boolean;
  let real: string;
  try {
    through = linked || lstatSync(from).isSymbolicLink();
    real = realpathSync.native(from);
  } catch (e) {
    const { code } = e as NodeJS.ErrnoException;
    if (code !== "ENOENT" && code !== "ELOOP") throw e;
    throw refuse("is a link that leads nowhere: remove it");
  }
  if (real !== copy.root && !inside(copy.root, real)) {
    throw refuse(
      "is a link that leads outside the film, so framevise copies nothing through it: remove " +
        "the link, or put a copy of what it leads to in its place",
    );
  }
  const stat = statSync(real);
  if (stat.isDirectory()) {
    if (open.some((o) => o === real || inside(real, o))) {
      throw refuse("leads back to a folder that holds it: remove the link");
    }
    mkdirSync(to);
    for (const entry of readdirSync(real)) {
      // The renderer's own output and framevise's cache, which the drawing does not read.
      if (entry === "renders" || (open.length === 1 && /^\.(hyperframes|fv)$/.test(entry))) {
        continue;
      }
      const next = join(real, entry);
      copyEntry(copy, next, join(name, entry), join(to, entry), [...open, real], through);
    }
    return;
  }
  const fault = fileFault(stat);
  if (fault) throw refuse(fault);
  copy.opening(real);
  const source = openSource(copy.root, real);
  if ("why" in source) {
    throw refuse("could not be read as the file it was: check it and run again");
  }
  try {
    if (through) copy.left -= Math.max(source.stat.size, 4096);
    if (copy.left < 0) {
      const most = LINKED_MAX_BYTES / 2 ** 20;
      throw refuse(`is reached through a link, and links lead to more than ${most} MB`);
    }
    writeFrom(source.fd, to);
  } finally {
    closeSync(source.fd);
  }
}

/** Writes what the open file `fd` holds to `to`, which must not be there yet. */
function writeFrom(fd: number, to: string): void {
  const out = openSync(to, "wx");
  try {
    const bytes = Buffer.allocUnsafe(CHUNK_BYTES);
    for (;;) {
      const read = readSync(fd, bytes, 0, bytes.length, null);
      if (read === 0) return;
      for (let done = 0; done < read; ) done += writeSync(out, bytes, done, read - done);
    }
  } finally {
    closeSync(out);
  }
}
