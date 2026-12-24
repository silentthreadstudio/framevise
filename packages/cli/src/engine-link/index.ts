/**
 * How a command reaches its film and the engine: the film folder from `--film` or by walking up to
 * a `film.json`, and a client of the engine in `FRAMEVISE_HOME`, started when none answers.
 */
import { existsSync, lstatSync, readdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import {
  connect,
  type EngineClient,
  EngineUnavailableError,
  engineHome,
  enginePaths,
} from "@framevise/engine/client";
import { hasControl, quoted } from "../control/index.ts";
import { UsageError } from "../output/index.ts";

/**
 * The film folder, absolute: `flag` resolved against `cwd`, else the nearest folder at or above
 * `cwd` holding a `film.json`. An empty `--film=` is refused rather than read as `cwd`, and so is a
 * folder whose path holds a control character (the arguments are checked, `cwd` is not) or, from
 * `--film`, a folder with no `film.json`: each before any engine is started. The engine checks the
 * folder is a registered film. When no film is found, the refusal names the films in `cwd`'s own
 * folders, or else how to start one.
 */
export function findFilm(flag: string | undefined, cwd: string = process.cwd()): string {
  if (flag === "") throw new UsageError("--film needs a folder: pass --film <dir>");
  const film = flag === undefined ? nearestFilm(cwd) : resolve(cwd, flag);
  if (hasControl(film))
    throw new UsageError(`the film folder ${quoted(film)} holds a control character`);
  if (flag !== undefined && !existsSync(join(film, "film.json"))) {
    throw new UsageError(`no film.json in ${quoted(film)}: pass --film <film folder>`);
  }
  return film;
}

function nearestFilm(cwd: string): string {
  for (let dir = resolve(cwd); ; dir = dirname(dir)) {
    if (existsSync(join(dir, "film.json"))) return dir;
    if (dirname(dir) === dir) break;
  }
  throw new UsageError(
    `no film.json in ${quoted(cwd)} or any folder above it${waysOn(filmsIn(cwd))}`,
  );
}

/** The folders looked into and the films named at most, so a big folder stays quick. */
const LOOKED_IN = 1000;
const NAMED = 5;

/**
 * The names of `cwd`'s own folders that hold a film, sorted. No link is followed, and a name
 * `--film` would be refused for is left out.
 */
function filmsIn(cwd: string): string[] {
  try {
    return readdirSync(cwd, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && !hasControl(entry.name))
      .map((entry) => entry.name)
      .sort()
      .slice(0, LOOKED_IN)
      .filter((name) => isFile(join(cwd, name, "film.json")));
  } catch {
    return [];
  }
}

function isFile(path: string): boolean {
  try {
    return lstatSync(path).isFile();
  } catch {
    return false;
  }
}

/** What to do where there is no film, `films` being those one folder down. */
function waysOn(films: string[]): string {
  if (films.length === 0) return ": start a film with framevise new <slug>, or pass --film <dir>";
  const named = films.slice(0, NAMED).map((name) => `--film ${quoted(name)}`);
  const more = films.length - named.length;
  const rest = more > 0 ? ` (${more} more not named)` : "";
  return `; its folders hold films${rest}: pass ${named.join(" or ")}`;
}

/**
 * A client of the engine in this process's engine home (`FRAMEVISE_HOME`), started when none
 * answers: `FRAMEVISE_ENGINE` when set, else the engine's `main.ts` on this runtime.
 */
export async function linkEngine(): Promise<EngineClient> {
  try {
    return await connect({ home: enginePaths(engineHome()).home });
  } catch (e) {
    // The client's own sentence. No engine can answer there, so it exits as for one that does not.
    if (e instanceof Error && e.name === "SocketPathError") {
      throw new EngineUnavailableError(e.message);
    }
    throw e;
  }
}
