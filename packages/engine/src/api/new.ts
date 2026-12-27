/**
 * `POST /v0/films/new`: the engine makes a film folder with a `film.json` skeleton and `idea.md`
 * and registers it in film mode, so the registry keeps its one writer.
 *
 * The film folder is `<root>/<slug>`: the root may lie anywhere, and nothing is written outside it,
 * so a symlink at the film's name is refused. The slug must be new to the registry, the journal and
 * the films this engine has loaded, even when such a film's folder is gone, since the engine serves
 * one film per id. The folder must be new or empty, outside every registered film. The work is
 * synchronous, so no other request runs between these checks and the writes. A failure removes
 * what was written.
 */
import { lstatSync, mkdirSync, readdirSync, realpathSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import {
  DEFAULT_HYPERFRAMES_VERSION,
  DEFAULT_PAGE_VERSION,
  type Format,
  type FormatId,
  type NewFilmRequest,
  type NewFilmResponse,
  type PagesBy,
  type ProcessDefinition,
  type Runners,
  type WindowedFilm,
} from "@framevise/spec";
import { registeredDirs, registeredWithId, registerFilm } from "../client/registry.ts";
import { codeOf, filmPath, realTarget } from "../film/confine.ts";
import { discardImport, inside, readFilm, readFilmJson } from "../film/index.ts";
import { stageGraph } from "../film/stages.ts";
import { gateId } from "../gates/index.ts";
import type { Journal } from "../journal/index.ts";
import { RefusalError } from "../process/index.ts";
import type { Films } from "./films.ts";

export interface NewFilmOptions {
  journal: Journal;
  /** The films the engine serves: a slug one of them holds is taken. */
  films: Films;
  /** The engine home, whose registry the film joins. */
  home: string;
  log: (message: string) => void;
}

/** What draws a new film's pages when nothing is said of it. */
const PAGES: PagesBy = "own";

/** What a new film pins and the steps it goes, by what draws its pages. */
const KINDS: Record<PagesBy, { runners: Runners; steps: () => ProcessDefinition }> = {
  own: { runners: { page: DEFAULT_PAGE_VERSION }, steps: stageGraph },
  hyperframes: { runners: { hyperframes: DEFAULT_HYPERFRAMES_VERSION }, steps: stageGraph },
};

const refuse = (message: string) => new RefusalError({ error: "validation", message });

export function newFilm(
  { slug, root, idea, format = "9x16", pages = PAGES }: NewFilmRequest,
  { journal, films, home, log }: NewFilmOptions,
): NewFilmResponse {
  const { runners, steps } = KINDS[pages];
  const definition = steps();
  refuseLongSlug(slug, definition);
  const dir = filmFolder(slug, root);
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
    write(dir, "film.json", `${JSON.stringify(skeleton(slug, format, runners), null, 2)}\n`);
    write(dir, "idea.md", idea ?? "");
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
  return { film: slug, dir };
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

/**
 * What a new film declares for its format, and the file its composition goes in.
 *
 * Margins are 7 % of each side in the older formats. 4:5 takes the sides' 75.6 px (7 % of 1080)
 * on all four: a feed post's name and caption sit outside the picture, though a player may lay a
 * small control over a corner. Chosen for now, until the safe areas are measured on the apps; so
 * is leaving out `decorationBelowY`. Its captions box ends where the title box does and holds two
 * lines. It has no `camera.minScale`: nothing reads it, and no 4:5 film has given a value.
 *
 * Text floors are cap heights (D89: 40 px at 1080). 9:16 is 54 and 1:1 is 50 because both are
 * watched at phone width, and 1:1 also in desktop feeds. 4:5 is 1080 wide, so a phone shows it at
 * the scale of the other two, and it is a feed post like 1:1: 50.
 */
const NEW_FORMATS: Record<FormatId, { root: string; format: Format }> = {
  "16x9": {
    root: "index.html",
    format: {
      w: 1920,
      h: 1080,
      safe: {
        title: { x: 134.4, y: 75.6, w: 1651.2, h: 928.8 },
        action: { x: 0, y: 0, w: 1920, h: 1080 },
        captions: { x: 134.4, y: 864, w: 1651.2, h: 140.4 },
      },
      floors: { textPx: 40, labelCapPx: 40 },
      camera: { minScale: 0.55 },
    },
  },
  "9x16": {
    root: "vertical.html",
    format: {
      w: 1080,
      h: 1920,
      safe: {
        title: { x: 75.6, y: 134.4, w: 928.8, h: 1651.2 },
        action: { x: 0, y: 0, w: 1080, h: 1920 },
        captions: { x: 75.6, y: 1536, w: 928.8, h: 249.6 },
        decorationBelowY: 1330,
      },
      floors: { textPx: 54, labelCapPx: 54 },
      camera: { minScale: 0.62 },
    },
  },
  "1x1": {
    root: "square.html",
    format: {
      w: 1080,
      h: 1080,
      safe: {
        title: { x: 75.6, y: 75.6, w: 928.8, h: 928.8 },
        action: { x: 0, y: 0, w: 1080, h: 1080 },
        captions: { x: 75.6, y: 864, w: 928.8, h: 140.4 },
      },
      floors: { textPx: 50, labelCapPx: 50 },
      camera: { minScale: 0.5 },
    },
  },
  "4x5": {
    root: "portrait.html",
    format: {
      w: 1080,
      h: 1350,
      safe: {
        title: { x: 75.6, y: 75.6, w: 928.8, h: 1198.8 },
        action: { x: 0, y: 0, w: 1080, h: 1350 },
        captions: { x: 75.6, y: 1074.4, w: 928.8, h: 200 },
      },
      floors: { textPx: 50, labelCapPx: 50 },
    },
  },
};

/**
 * The `film.json` a new film starts from, designed in one format; others are added on request. The
 * schema needs a beat or a window, so it has one placeholder window. It lists no source yet.
 */
function skeleton(slug: string, id: FormatId, runners: Runners): WindowedFilm {
  const { root, format } = NEW_FORMATS[id];
  return {
    $schema: "film.v0.json",
    specVersion: 0,
    id: slug,
    title: slug,
    fps: 30,
    runners,
    formats: { [id]: format },
    world: { seed: 0, tokens: {}, text: {} },
    composition: { roots: { [id]: root }, windows: [{ id: "film", from: 0, to: 1 }] },
    sound: {
      mix: { targetLufs: { film: -16, share: -16, short: -14 }, maxDbtp: -2, bed: false },
    },
  };
}
