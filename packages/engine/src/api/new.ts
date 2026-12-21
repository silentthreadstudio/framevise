/**
 * `POST /v0/films/new`: the engine makes a film folder with a `film.json` skeleton and `idea.md`
 * and registers it in film mode, so the registry keeps its one writer.
 *
 * The film folder is `<root>/<slug>`: the root may lie anywhere, and nothing is written outside it,
 * so a symlink at the film's name is refused. The slug must be new to the registry and the journal,
 * and the folder new or empty, outside every registered film. The work is synchronous, so no other
 * request runs between these checks and the writes. A failure removes what was written.
 */
import { lstatSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  DEFAULT_HYPERFRAMES_VERSION,
  type NewFilmRequest,
  type NewFilmResponse,
  type WindowedFilm,
} from "@framevise/spec";
import { registeredDirs, registeredWithId, registerFilm } from "../client/registry.ts";
import { codeOf, realTarget } from "../film/confine.ts";
import { discardImport, inside, readFilm } from "../film/index.ts";
import { stageGraph } from "../film/stages.ts";
import type { Journal } from "../journal/index.ts";
import { RefusalError } from "../process/index.ts";

export interface NewFilmOptions {
  journal: Journal;
  /** The engine home, whose registry the film joins. */
  home: string;
  log: (message: string) => void;
}

const refuse = (message: string) => new RefusalError({ error: "validation", message });

export function newFilm(
  { slug, root, driver, idea }: NewFilmRequest,
  { journal, home, log }: NewFilmOptions,
): NewFilmResponse {
  const dir = filmFolder(slug, root);
  refuseTaken(slug, dir, journal, home);

  let made: string | undefined;
  try {
    made = mkdirSync(dir, { recursive: true });
  } catch (e) {
    throw refuse(`${dir} cannot be made (${String(codeOf(e))})`);
  }
  try {
    write(dir, "film.json", `${JSON.stringify(skeleton(slug), null, 2)}\n`);
    write(dir, "idea.md", idea ?? "");
    readFilm(dir);
    try {
      registerFilm({ dir, definition: stageGraph(driver) }, home);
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
  return { film: slug, dir, driver };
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

/** Refuses a slug or a folder that a registered or journaled film holds already. */
function refuseTaken(slug: string, dir: string, journal: Journal, home: string): void {
  let holder: string | undefined;
  let dirs: string[];
  try {
    holder = registeredWithId(slug, home);
    dirs = registeredDirs(home);
  } catch (e) {
    throw refuse(e instanceof Error ? e.message : String(e));
  }
  if (holder) throw refuse(`film id ${slug} is registered already, at ${holder}`);
  if (journal.gates(slug).length > 0 || journal.submissions(slug).length > 0) {
    throw refuse(
      `the journal already holds a film ${slug}; a new film never writes over its history`,
    );
  }
  if (dirs.includes(dir)) throw refuse(`${dir} is registered already`);
  const host = dirs.find((other) => inside(other, dir));
  if (host) throw refuse(`${dir} lies inside the registered film folder ${host}`);
}

/** Creates `name` in the film folder; it never writes over a file or through a symlink. */
function write(dir: string, name: string, text: string): void {
  try {
    writeFileSync(join(dir, name), text, { flag: "wx" });
  } catch (e) {
    throw refuse(`${join(dir, name)} cannot be written (${String(codeOf(e))})`);
  }
}

/**
 * The `film.json` a new film starts from. It is designed 9:16 first; other formats are added on
 * request. The schema needs a beat or a window, so it has one placeholder window, and its driver
 * stays authored until the script stage locks a real take.
 */
function skeleton(slug: string): WindowedFilm {
  return {
    $schema: "film.v0.json",
    specVersion: 0,
    id: slug,
    title: slug,
    fps: 30,
    runners: { hyperframes: DEFAULT_HYPERFRAMES_VERSION },
    formats: {
      "9x16": {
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
    world: { seed: 0, tokens: {}, text: {} },
    timeline: { driver: { kind: "authored" } },
    composition: { roots: { "9x16": "vertical.html" }, windows: [{ id: "film", from: 0, to: 1 }] },
    sound: {
      mix: { targetLufs: { film: -16, share: -16, short: -14 }, maxDbtp: -2, bed: false },
    },
  };
}
