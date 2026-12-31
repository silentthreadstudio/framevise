/**
 * The copy of a project that a page is drawn again from. The page's own script can read and send
 * whatever is in it, and a film may come from a stranger: so only what really lies inside the film
 * folder goes in. That folder is the one the command was given, taken before anything of the film
 * is drawn, never searched for. A file is judged on the descriptor it is then read from, not on its
 * name, so one swapped for a link meanwhile is not copied. What may not go in is left out and
 * named, so the page is answered as for a file that is not there.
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
  rmSync,
  statSync,
  writeSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, relative, resolve, sep } from "node:path";
import { fileFault, printable } from "../client/registry.ts";
import { inside, openSource } from "../film/confine.ts";

/** The most a copy takes through the links of a project: each file at its size, 4 kB at least. */
const LINKED_MAX_BYTES = 512 * 2 ** 20;
const CHUNK_BYTES = 2 ** 20;

/** Why a project is not copied: one sentence that names what it found and says what to do. */
export class CopyRefused extends Error {}

/** A film folder as a command found it: the border of every copy the command takes. */
export interface FilmBorder {
  /** As the command was given it, which is how a copy's answer names what lies in it. */
  dir: string;
  /** Its real path, and which folder was there. */
  root: string;
  dev: number;
  ino: number;
}

/** The border of the film at `dir`; taken at the start of a command, before anything is drawn. */
export function filmBorder(dir: string): FilmBorder {
  const root = realpathSync.native(dir);
  const { dev, ino } = statSync(root);
  return { dir: resolve(dir), root, dev, ino };
}

/** Refuses a border whose path no longer holds the folder that was there. */
function stillThere({ root, dev, ino }: FilmBorder): void {
  const now = statSync(root, { throwIfNoEntry: false });
  if (now?.dev === dev && now.ino === ino) return;
  throw new CopyRefused(
    "the film folder is not the one this command began with, so framevise copies nothing of " +
      "it: run the command again",
  );
}

/** What a copy did not take: the path it has in the project, and why. */
interface LeftOut {
  at: string;
  name: string;
  why: string;
  mend: string;
  /** The `node_modules` it lies in, when it is one of the folder's hard links. */
  folder?: string | undefined;
}

interface Copy {
  /** The film folder's real path. */
  root: string;
  /** What links may still lead to, in bytes. */
  left: number;
  leftOut: LeftOut[];
  opening: (path: string) => void;
}

/** Version control and Python's environment: no page draws from them. */
const NOT_DRAWN_FROM = /^\.(git|hg|svn|venv)$/i;
/** The most left out things an answer names before it counts the rest. */
const NAMED = 3;

/**
 * Copies `project` to `to` with no link in it: what a link points to is copied in its place, so
 * that nothing written in the copy can reach the film. Left out, and said in the answer when there
 * are any: a link that leads outside the film, nowhere, or back to a folder that holds it; a hard
 * link; and anything that is no file or folder. Refused: a project folder that is one of those, one
 * whose `composition` is, links that lead to more than `LINKED_MAX_BYTES`, and a film folder that
 * is no longer the one `border` was taken of. `held` is the real path of the folder the copy is
 * made in, which the copy never enters. `opening` runs between the judging of a file's name and its
 * opening; a test swaps a link there.
 */
export function copyProject(
  border: FilmBorder,
  { project, composition }: { project: string; composition: string },
  to: string,
  held: string,
  opening: (path: string) => void = () => {},
): string | undefined {
  stillThere(border);
  const at = resolve(project);
  const copy: Copy = { root: border.root, left: LINKED_MAX_BYTES, leftOut: [], opening };
  copyEntry(copy, at, { name: relative(border.dir, at), at: "" }, to, [held], false);
  stillThere(border);
  refuseWithout(composition, copy.leftOut);
  return told(copy.leftOut);
}

/** Refuses a copy that was made without its page. */
function refuseWithout(composition: string, leftOut: readonly LeftOut[]): void {
  const page = leftOut.find((l) => composition === l.at || composition.startsWith(`${l.at}/`));
  if (!page) return;
  throw new CopyRefused(
    `${page.name} ${page.why}, so framevise copies nothing of it: ${page.mend}`,
  );
}

/** A copy that takes a file of the project only once it is asked for. */
export interface AskedCopy {
  /**
   * Takes one file, by its path in the project, where it is not there yet: judged as one of a whole
   * copy is, and nothing where that would not hold it.
   */
  take(name: string): void;
  /** Whether each file it took is still the one of the film; it lets go of those that are not. */
  current(): boolean;
  /** The sentence of what was not taken, as `copyProject` gives it. */
  leftOut(): string | undefined;
}

/** Such a copy of `project`, at `to`, which is made here; `held` as for `copyProject`. */
export function askedCopy(
  border: FilmBorder,
  { project, composition }: { project: string; composition: string },
  to: string,
  held: string,
): AskedCopy {
  const from = resolve(project);
  const copy: Copy = { root: border.root, left: LINKED_MAX_BYTES, leftOut: [], opening: () => {} };
  /** What each file that was taken was, so that another in its place is seen. */
  const taken = new Map<string, string>();
  mkdirSync(to);
  return {
    take(name) {
      const at = relative(from, resolve(from, name));
      if (at === "" || taken.has(at) || !inside(from, join(from, at))) return;
      const parts = at.split(sep);
      if (parts.some((part, i) => notDrawnFrom(part, i === 0))) return;
      stillThere(border);
      const is = stampOf(join(from, at));
      if (!is || is.folder) return;
      // Through a link on its way too: what links lead to is counted.
      const linked = is.real !== join(realpathSync.native(from), at);
      mkdirSync(dirname(join(to, at)), { recursive: true });
      const entry = { name: relative(border.dir, join(from, at)), at };
      copyEntry(copy, join(from, at), entry, join(to, at), [held], linked);
      refuseWithout(composition, copy.leftOut);
      if (existsSync(join(to, at))) taken.set(at, is.stamp);
    },
    current() {
      stillThere(border);
      const others = [...taken].filter(([at, stamp]) => stampOf(join(from, at))?.stamp !== stamp);
      for (const [at] of others) {
        rmSync(join(to, at), { force: true });
        taken.delete(at);
      }
      return others.length === 0;
    },
    leftOut: () => told(copy.leftOut),
  };
}

/** Which file a path leads to and its state, which any write changes; nothing for none. */
function stampOf(path: string): { real: string; folder: boolean; stamp: string } | undefined {
  try {
    const real = realpathSync.native(path);
    const is = statSync(real, { bigint: true });
    const stamp = [real, is.dev, is.ino, is.size, is.mtimeNs, is.ctimeNs].join(" ");
    return { real, folder: is.isDirectory(), stamp };
  } catch {
    // What is there and leads nowhere is judged as any other.
    const link = lstatSync(path, { throwIfNoEntry: false });
    return link && { real: "", folder: false, stamp: "" };
  }
}

/** What no copy takes of a folder: `top` where it is the project's own. */
const notDrawnFrom = (name: string, top: boolean) =>
  // The renderer's own output and framevise's cache, which the drawing does not read.
  name === "renders" || (top && /^\.(hyperframes|fv)$/.test(name)) || NOT_DRAWN_FROM.test(name);

/** One sentence for each thing left out, or for each `node_modules` of hard links. */
function told(leftOut: readonly LeftOut[]): string | undefined {
  const said = new Set(
    leftOut.map(({ name, why, mend, folder }) =>
      folder === undefined
        ? `${name} ${why}, so it is left out of the page's copy: ${mend}`
        : `${folder} holds files with other hard links, so they are left out of the page's copy: ` +
          `to mend them all, copy the folder with \`cp -R\` and put the copy in its place`,
    ),
  );
  if (said.size === 0) return undefined;
  const more = said.size - NAMED;
  return [...said].slice(0, NAMED).join("; ") + (more > 0 ? `; and ${more} more` : "");
}

/** How an entry is known: as the film spells it, and its path in the project. */
interface Entry {
  name: string;
  at: string;
}

/** `from` is where the entry is read. */
function copyEntry(
  copy: Copy,
  from: string,
  entry: Entry,
  to: string,
  open: readonly string[],
  linked: boolean,
): void {
  const name = printable(entry.name || "the project folder");
  const leaveOut = (why: string, mend: string, folder?: string) => {
    // The project folder itself left out is no copy at all.
    if (entry.at === "") {
      throw new CopyRefused(`${name} ${why}, so framevise copies nothing through it: ${mend}`);
    }
    copy.leftOut.push({ at: entry.at, name, why, mend, folder });
  };
  let through: boolean;
  let real: string;
  try {
    through = linked || lstatSync(from).isSymbolicLink();
    real = realpathSync.native(from);
  } catch (e) {
    const { code } = e as NodeJS.ErrnoException;
    if (code !== "ENOENT" && code !== "ELOOP") throw e;
    leaveOut("is a link that leads nowhere", "remove it");
    return;
  }
  if (real !== copy.root && !inside(copy.root, real)) {
    leaveOut(
      "is a link that leads outside the film",
      "remove the link, or put a copy of what it leads to in its place",
    );
    return;
  }
  const stat = statSync(real);
  if (stat.isDirectory()) {
    if (open.some((o) => o === real || inside(real, o))) {
      leaveOut("leads back to a folder that holds it", "remove the link");
      return;
    }
    mkdirSync(to);
    for (const child of readdirSync(real)) {
      if (notDrawnFrom(child, open.length === 1)) continue;
      const next = { name: join(entry.name, child), at: join(entry.at, child) };
      copyEntry(copy, join(real, child), next, join(to, child), [...open, real], through);
    }
    return;
  }
  const fault = fileFault(stat);
  if (fault) {
    const modules = stat.isFile() ? nodeModules(entry.name) : undefined;
    const [why = fault, mend = "replace it"] = fault.split("; ");
    leaveOut(why, mend, modules);
    return;
  }
  copy.opening(real);
  const source = openSource(copy.root, real);
  if ("why" in source) {
    leaveOut("could not be read as the file it was", "check it and run again");
    return;
  }
  try {
    if (through) copy.left -= Math.max(source.stat.size, 4096);
    if (copy.left < 0) {
      const most = LINKED_MAX_BYTES / 2 ** 20;
      throw new CopyRefused(
        `${name} is reached through a link, and links lead to more than ${most} MB`,
      );
    }
    writeFrom(source.fd, to);
  } finally {
    closeSync(source.fd);
  }
}

/** The `node_modules` folder a path lies in, or undefined. */
function nodeModules(name: string): string | undefined {
  for (let dir = dirname(name); dir !== dirname(dir); dir = dirname(dir)) {
    if (basename(dir) === "node_modules") return printable(dir);
  }
  return undefined;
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

/**
 * Where page copies are made: the scratch folder of the engine's runner, which every engine start
 * empties, so a crash leaves a copy of the film no longer than until then.
 */
let pageScratch: string | undefined;

/** Has page copies made in `dir` from now on. */
export function makePagesIn(dir: string): void {
  pageScratch = dir;
}

/** That folder while its engine home is there, else the system's temporary folder. */
export function pageBase(): string {
  if (!pageScratch || !existsSync(dirname(pageScratch))) return tmpdir();
  mkdirSync(pageScratch, { recursive: true, mode: 0o700 });
  return pageScratch;
}
