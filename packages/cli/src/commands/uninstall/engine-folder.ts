/**
 * What of the engine home is framevise's own, to be removed with all of framevise. Only names that
 * framevise gives are taken, so whatever else lies there stays, and so does the folder then. A link
 * is taken out as a link: what it leads to is never read or removed. An entry that holds a film stays
 * whole.
 */
import {
  existsSync,
  lstatSync,
  readdirSync,
  readlinkSync,
  realpathSync,
  rmdirSync,
  rmSync,
  unlinkSync,
} from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { enginePaths, librariesFolder } from "@framevise/engine/client";
import { TOOLS } from "@framevise/spec";
import { FOLDERS_FILE, START_FILE } from "../install/folders.ts";
import { below, real } from "../install/scope.ts";

/** Something that stays, and why or what to do about it. */
export interface Left {
  path: string;
  why: string;
}

export interface EngineFolder {
  dir: string;
  /** What goes, by its path; the journal last, so that a removal that broke off can be done again. */
  goes: string[];
  bytes: { all: number; tools: number; voice: number };
  left: Left[];
}

/** What the engine and the command write there beside the paths of `enginePaths`. */
const RECORDS = [
  ...["staged", "chunks.noindex", "timeline", "running.json", "export.json"],
  ...[FOLDERS_FILE, START_FILE],
  // The Finder's own note of how a folder looks.
  ".DS_Store",
];
/** Files being written when a program was cut off, and the engine's under a private name. */
const PARTIAL =
  /^(?:(?:films|folders|start)\.json\.\d+|export\.json|running\.json)\.tmp$|^\.[0-9a-f]{8}$/;
/** What a person put there or paid for. */
const THEIRS: Record<string, string> = {
  "secrets.env": "holds the keys you wrote there: delete it yourself if you do not need them",
  "failed-voice": "holds voice takes you paid for: delete it yourself if you do not need them",
};
/** Where framevise's own programs go in `tools`: one folder a tool, Python's, and unfinished ones. */
const TOOL_FOLDERS = new Set([...TOOLS.map(({ id }) => id as string), "python"]);
const UNFINISHED = /^\.work-\d+-/;

const at = (path: string) => lstatSync(path, { throwIfNoEntry: false });

interface Weight {
  bytes: number;
  /** A folder with a `film.json`, wherever it lies below. */
  film?: string;
}

/** What `path` takes on the disk, and whether a film lies in it. No link is followed. */
function weigh(path: string, seen = new Set<string>()): Weight {
  const stat = at(path);
  if (!stat) return { bytes: 0 };
  const key = `${stat.dev}:${stat.ino}`;
  if (stat.nlink > 1 && !stat.isDirectory()) {
    if (seen.has(key)) return { bytes: 0 };
    seen.add(key);
  }
  const weight: Weight = { bytes: stat.blocks * 512 };
  if (!stat.isDirectory()) return weight;
  for (const name of readdirSync(path)) {
    if (name === "film.json") weight.film = path;
    const inner = weigh(join(path, name), seen);
    weight.bytes += inner.bytes;
    weight.film ??= inner.film as string;
  }
  return weight;
}

/** Why the folder as a whole is left alone; undefined for one that is framevise's. */
function whyWhole(dir: string, person: string): string | undefined {
  if (at(dir)?.isSymbolicLink()) {
    return `is a link to ${readlinkSync(dir)}, and framevise follows no link: delete that folder yourself`;
  }
  const own = real(dir);
  if (own === real(person) || below(own, real(person))) {
    return "is not a folder of framevise's own, and what is in it cannot be told apart";
  }
  if (existsSync(join(dir, "film.json")) || existsSync(join(dir, ".fv"))) {
    return "holds a film or was set up for films, so framevise removes nothing in it";
  }
  return undefined;
}

/**
 * Looks through the engine home `home` and changes nothing; undefined where no engine ever ran.
 * `films` are the folders of the films it knows.
 */
export function engineFolder(
  home: string,
  films: readonly string[],
  person: string = homedir(),
): EngineFolder | undefined {
  const dir = resolve(home);
  if (!at(dir)) return undefined;
  const found: EngineFolder = {
    ...{ dir, goes: [], bytes: { all: 0, tools: 0, voice: 0 }, left: [] },
  };
  const whole = whyWhole(dir, person);
  if (whole !== undefined) return { ...found, left: [{ path: dir, why: whole }] };

  const paths = enginePaths(dir);
  const libraries = librariesFolder(dir);
  const tools = join(dir, "tools");
  const models = join(dir, "models");
  const heavy = [
    join(dir, "audio"),
    ...["", ".before", ".partial", ".by"].map((more) => `${libraries}${more}`),
  ];
  const last = ["", "-shm", "-wal", "-journal"].map((more) => `${paths.journal}${more}`);
  const own = new Set([
    ...[...heavy, models, paths.socket, paths.lock, paths.registry, paths.token, paths.log],
    ...[...RECORDS.map((name) => join(dir, name)), ...last],
  ]);
  const names = readdirSync(dir).sort();
  // Another folder may have a `tools` or `models` too: nothing is taken where no engine ever was.
  const known = [paths.journal, paths.registry, paths.log, join(dir, FOLDERS_FILE)];
  if (!known.some((path) => at(path))) return undefined;

  const homes = films.map(real);
  const take = (path: string, kind?: "tools" | "voice") => {
    const { bytes, film } = weigh(path);
    const inside =
      homes.find((one) => at(path)?.isDirectory() && (one === path || below(real(path), one))) ??
      // The engine empties this one itself at every start.
      (path === join(dir, "chunks.noindex") ? undefined : film);
    if (inside !== undefined) {
      found.left.push({ path, why: `holds a film, ${inside}, so it stays whole` });
      return;
    }
    found.goes.push(path);
    found.bytes.all += bytes;
    if (kind) found.bytes[kind] += bytes;
  };
  const stranger = (path: string) =>
    found.left.push({ path, why: "is not framevise's, or framevise does not know it" });

  for (const name of names) {
    const path = join(dir, name);
    if (path === paths.starting || last.includes(path)) continue;
    if (Object.hasOwn(THEIRS, name)) found.left.push({ path, why: THEIRS[name] as string });
    else if (path === tools && at(path)?.isDirectory()) {
      for (const tool of readdirSync(path).sort()) {
        const one = join(path, tool);
        if (TOOL_FOLDERS.has(tool) || UNFINISHED.test(tool) || tool === ".DS_Store") {
          take(one, "tools");
        } else stranger(one);
      }
    } else if (
      path === tools ||
      own.has(path) ||
      (PARTIAL.test(name) && !at(path)?.isDirectory())
    ) {
      take(path, path === models ? "voice" : heavy.includes(path) ? "tools" : undefined);
    } else stranger(path);
  }
  for (const path of last) if (at(path)) take(path);
  return found;
}

/** Removes what `path` is itself: a folder with all in it, a file, or a link and not its target. */
function remove(path: string): void {
  const stat = at(path);
  if (!stat) return;
  if (stat.isDirectory()) rmSync(path, { recursive: true, force: true });
  else unlinkSync(path);
}

/**
 * Removes what `folder` says goes, and gives what could not be. `released` lets other programs
 * start an engine again; it is called before the folder itself goes, which is only when it is empty.
 */
export function removeEngineFolder(folder: EngineFolder, released: () => void): Left[] {
  const failed: Left[] = [];
  for (const path of folder.goes) {
    if (!at(path)) continue;
    try {
      // The folders on the way are looked at again: none may have become a link meanwhile.
      if (realpathSync(join(path, "..")) !== real(folder.dir) && !inTools(folder.dir, path)) {
        throw new Error("the folder it lies in was changed meanwhile");
      }
      remove(path);
    } catch (e) {
      failed.push({ path, why: `could not be removed: ${e instanceof Error ? e.message : e}` });
    }
  }
  released();
  for (const dir of [join(folder.dir, "tools"), folder.dir]) {
    try {
      if (at(dir)?.isDirectory()) rmdirSync(dir);
    } catch {
      // Something stays in it, which is said.
    }
  }
  return failed;
}

const inTools = (dir: string, path: string) =>
  realpathSync(join(path, "..")) === join(real(dir), "tools");
