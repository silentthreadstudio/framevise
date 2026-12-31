/**
 * `POST /v0/films/new`: the engine makes a film folder with a `film.json` skeleton, and `idea.md`
 * when an idea came along, and registers it in film mode, so the registry keeps its one writer. A
 * film gets its own copy of the film libraries, when the user installed them.
 *
 * The film folder is `<root>/<slug>`: the root may lie anywhere, and nothing is written outside it,
 * so a symlink at the film's name is refused. The slug must be new to the registry, the journal and
 * the films this engine has loaded, even when such a film's folder is gone, since the engine serves
 * one film per id. The folder must be new or empty, outside every registered film. The work is
 * synchronous, so no other request runs between these checks and the writes. A failure removes
 * what was written. A film library copy that fails is only logged: the film is whole without it.
 */
import { lstatSync, mkdirSync, readdirSync, realpathSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import {
  DEFAULT_HYPERFRAMES_VERSION,
  DEFAULT_PAGE_VERSION,
  inSteps,
  type NewFilmRequest,
  type NewFilmResponse,
  type PagesBy,
  type ProcessDefinition,
  type Runners,
} from "@framevise/spec";
import { registeredDirs, registeredWithId, registerFilm } from "../client/registry.ts";
import { codeOf, filmPath, realTarget } from "../film/confine.ts";
import { discardImport, inside, readFilm, readFilmJson } from "../film/index.ts";
import { NEW_FORMATS, skeleton } from "../film/skeleton.ts";
import { stageGraph } from "../film/stages.ts";
import { gateId } from "../gates/index.ts";
import type { Journal } from "../journal/index.ts";
import { RefusalError } from "../process/index.ts";
import { stepsGraph } from "../steps/order.ts";
import { copyLibraries } from "../tools/libraries.ts";
import type { Films } from "./films.ts";

export interface NewFilmOptions {
  journal: Journal;
  /** The films the engine serves: a slug one of them holds is taken. */
  films: Films;
  /** The engine home, whose registry the film joins. */
  home: string;
  log: (message: string) => void;
  /** Makes films in the order before the six steps, whose own rules are still tested. */
  earlier?: boolean | undefined;
}

/** What draws a new film's pages when nothing is said of it. */
const PAGES: PagesBy = "own";

/** What a new film pins and the steps it goes, by what draws its pages. */
const KINDS: Record<PagesBy, { runners: Runners; steps: () => ProcessDefinition }> = {
  own: { runners: { page: DEFAULT_PAGE_VERSION }, steps: stepsGraph },
  hyperframes: { runners: { hyperframes: DEFAULT_HYPERFRAMES_VERSION }, steps: stageGraph },
};

const refuse = (message: string) => new RefusalError({ error: "validation", message });

export function newFilm(
  { slug, title, root, idea, format, after, pages = PAGES }: NewFilmRequest,
  { journal, films, home, log, earlier }: NewFilmOptions,
): NewFilmResponse {
  const { runners, steps } = KINDS[pages];
  const definition = earlier ? stageGraph() : steps();
  refuseLongSlug(slug, definition);
  const old = after === undefined ? undefined : olderFilm(after, films);
  const dir = filmFolder(slug, old === undefined ? root : dirname(old));
  refuseTaken(slug, dir, { journal, films, home });

  // A link put at the film's name since the check above is refused before anything is made.
  filmPath(dirname(dir), basename(dir));
  let made: string | undefined;
  try {
    made = mkdirSync(dir, { recursive: true });
  } catch (e) {
    throw refuse(`${dir} cannot be made (${String(codeOf(e))})`);
  }
  try {
    const film = skeleton(slug, format ?? shapeOf(old), runners, { title, after });
    write(dir, "film.json", `${JSON.stringify(film, null, 2)}\n`);
    if (earlier || idea) write(dir, "idea.md", idea ?? "");
    readFilm(dir);
    try {
      registerFilm({ dir, definition }, home);
    } catch (e) {
      throw refuse(e instanceof Error ? e.message : String(e));
    }
  } catch (e) {
    // Best effort: a cleanup that fails is logged, and the film's own error is the answer.
    try {
      discardImport({ dir, made });
    } catch (cleanup) {
      log(`making the film ${slug} failed and ${dir} could not be removed: ${cleanup}`);
    }
    throw e;
  }
  // A film without them is whole: its makers then ask for what they need.
  try {
    copyLibraries(home, dir);
  } catch (e) {
    log(`the film libraries could not be copied into ${dir}: ${e}`);
  }
  // The film worked on last is the one meant where a folder holds several.
  if (inSteps(definition.stages.map((s) => s.id))) {
    const at = new Date().toISOString();
    journal.appendHost(slug, { session: "", what: "began", at, rounds: true });
  }
  return { film: slug, dir };
}

/** The shape of the film in `old`, for its new version; upright where there is none to follow. */
function shapeOf(old: string | undefined): NonNullable<NewFilmRequest["format"]> {
  if (old === undefined) return "9x16";
  const { formats = {} } = readFilmJson(old, "film.json") as { formats?: object };
  const [id] = Object.keys(formats);
  return Object.keys(NEW_FORMATS).find((f): f is keyof typeof NEW_FORMATS => f === id) ?? "9x16";
}

/** The folder of the film `after` names. */
function olderFilm(after: string, films: Films): string {
  const old = loadedAt(films, after);
  if (old === undefined) {
    throw refuse(`there is no film ${after} to make a new version of: write its folder's name`);
  }
  return old;
}

/** The real path of `<root>/<slug>`, which must be new or an empty folder. */
function filmFolder(slug: string, root: string): string {
  const base = realTarget(root);
  const path = join(base, slug);
  const real = realTarget(path);
  const stat = lstatSync(path, { throwIfNoEntry: false });
  if (!stat) return real;
  if (stat.isSymbolicLink()) {
    throw refuse(`${path} is a symlink, and a film is never written outside the root ${base}`);
  }
  if (!stat.isDirectory() || listed(real).length > 0) {
    throw refuse(`${real} already exists and is not an empty folder`);
  }
  return real;
}

/** The names in `folder`; a folder the engine cannot list is refused by name. */
function listed(folder: string): string[] {
  try {
    return readdirSync(folder);
  } catch (e) {
    throw refuse(`${folder} cannot be listed (${String(codeOf(e))})`);
  }
}

/**
 * Refuses a slug whose gate ids would be too long, naming it: the film would be registered and
 * never load. It also keeps the folder's name within what a volume takes.
 */
function refuseLongSlug(slug: string, { stages }: ProcessDefinition): void {
  for (const { gate } of stages) {
    if (!gate) continue;
    try {
      gateId(slug, gate);
    } catch {
      throw refuse(
        `the slug ${slug} is too long: its gate id ${slug}.${gate} is over 128 characters; ` +
          "choose a shorter slug",
      );
    }
  }
}

/**
 * Refuses a slug that a registered, loaded or journaled film holds, and a folder inside a
 * registered film.
 */
function refuseTaken(
  slug: string,
  dir: string,
  { journal, films, home }: Pick<NewFilmOptions, "journal" | "films" | "home">,
): void {
  let holder: string | undefined;
  let dirs: string[];
  try {
    holder = registeredWithId(slug, home);
    dirs = registeredDirs(home);
  } catch (e) {
    throw refuse(e instanceof Error ? e.message : String(e));
  }
  if (holder) throw refuse(`film id ${slug} is registered already, at ${holder}`);
  // With no readable id left on disk: the film the engine loaded under this slug, or a registered
  // folder of this name, which is where `new` put a film of this slug.
  const lost =
    loadedAt(films, slug) ??
    dirs.find((d) => basename(d).toLowerCase() === slug && filmIdAt(d) === undefined);
  if (lost !== undefined) {
    throw refuse(
      `film id ${slug} is held by the film registered at ${lost}, whose folder or film.json is ` +
        "gone or changed: put it back, or choose another slug",
    );
  }
  if (journal.gates(slug).length > 0 || journal.submissions(slug).length > 0) {
    throw refuse(
      `the journal already holds a film ${slug}; a new film never writes over its history`,
    );
  }
  const host = dirs.map(real).find((other) => inside(other, dir));
  if (host) throw refuse(`${dir} lies inside the registered film folder ${host}`);
}

/** The folder of the film the engine holds under `slug`, loading the registered ones to look. */
function loadedAt(films: Films, slug: string): string | undefined {
  try {
    // A film is looked up by a gate id; the gate's own name plays no part.
    return films.byGate(`${slug}.research`).dir;
  } catch (e) {
    if (e instanceof RefusalError && e.body.error === "not_found") return undefined;
    throw e;
  }
}

/** The `id` in the folder's `film.json`, or undefined when there is none to read. */
function filmIdAt(dir: string): string | undefined {
  try {
    const id = (readFilmJson(dir, "film.json") as { id?: unknown } | null)?.id;
    return typeof id === "string" ? id : undefined;
  } catch {
    return undefined;
  }
}

/** The real path of a registered folder, or the folder as stored when it is gone. */
function real(dir: string): string {
  try {
    return realpathSync.native(dir);
  } catch {
    return dir;
  }
}

/** Creates `name` in the film folder; it never writes over a file or through a symlink. */
function write(dir: string, name: string, text: string): void {
  const file = filmPath(dir, name);
  try {
    writeFileSync(file, text, { flag: "wx" });
  } catch (e) {
    throw refuse(`${join(dir, name)} cannot be written (${String(codeOf(e))})`);
  }
}
