/**
 * How a command reaches its film and the engine: the film folder from `--film` or by walking up to
 * a `film.json`, and a client of the engine in `FRAMEVISE_HOME`, started when none answers.
 */
import { existsSync, lstatSync, readdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import {
  connect,
  type EngineClient,
  EngineError,
  EngineUnavailableError,
  engineHome,
  enginePaths,
} from "@framevise/engine/client";
import { escaped, hasControl, quoted } from "../control/index.ts";
import { UsageError } from "../output/index.ts";
import { CopyError, word } from "./copy.ts";
import { filmsRoot } from "./root.ts";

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
  throw noFilm(cwd);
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

/**
 * The new film a command means, with a client of its engine: the one `flag` names or the folder is
 * in, else, where the folder's own folders or those of the folder films go to hold films, the one
 * worked on last.
 */
export async function linkFilm(
  flag: string | undefined,
  cwd: string = process.cwd(),
): Promise<{ engine: EngineClient; film: string }> {
  let film: string | undefined;
  try {
    film = findFilm(flag, cwd);
  } catch (e) {
    if (flag !== undefined || hasControl(cwd)) throw e;
    const folder = [cwd, filmsRoot(cwd)].find((dir) => filmsIn(dir).length > 0);
    if (folder === undefined) throw e;
    const engine = await linkEngine();
    try {
      return { engine, film: (await engine.stepWhich({ folder })).film };
    } catch (none) {
      // Only earlier films are there, which are named with `--film`.
      if (none instanceof EngineError && none.body.error === "not_found") throw e;
      throw none;
    }
  }
  return { engine: await linkEngine(), film };
}

/**
 * The refusal where there is no film, with what to do: the `--film` to pass for a film one folder
 * down, or how to start one.
 */
function noFilm(cwd: string): UsageError {
  const where = `no film.json in ${quoted(cwd)} or any folder above it`;
  const films = filmsIn(cwd);
  if (films.length === 0) {
    return new UsageError(`${where}: start a film with framevise new <slug>, or pass --film <dir>`);
  }
  const held = (named: number) => {
    const more = films.length - named;
    return `${where}; its folders hold films${more > 0 ? ` (${more} more not named)` : ""}`;
  };
  // `=` keeps a folder name that starts with `-` from reading as a flag.
  const flag = (name: string) => `--film=${word(name)}`;
  const named = films.slice(0, NAMED);
  const message = `${held(named.length)}: pass ${named.map(flag).join(" or ")}`;
  // A line is printed with direction marks escaped, which would name another folder.
  const typed = films.filter((name) => escaped(name) === name).slice(0, NAMED);
  if (typed.length === 0) return new UsageError(message);
  return new CopyError(message, {
    body: {
      error: "usage",
      message: `${held(typed.length)}: add one of the flags printed below`,
    },
    lines: ["framevise: flags that choose a film:", ...typed.map((name) => `  ${flag(name)}`)],
  });
}

const STARTING = "framevise is starting. The first time can take a minute.\n";

/** How long a host's hook waits for an engine: a tool of the conversation waits as long. */
export const HOOK_WAIT_MS = 10_000;

/**
 * A client of the engine in this process's engine home (`FRAMEVISE_HOME`), started when none
 * answers: `FRAMEVISE_ENGINE` when set, else the engine's `main.ts` on this runtime. With
 * `autostart` false it starts none, and refuses. `waitMs`: for a caller that nobody watches and
 * that others wait on, how long an engine has to answer; it goes on starting after that.
 */
export async function linkEngine(autostart = true, waitMs?: number): Promise<EngineClient> {
  try {
    return await connect({
      home: enginePaths(engineHome()).home,
      autostart,
      ...(waitMs === undefined
        ? { onSlow: () => void process.stderr.write(STARTING) }
        : { startTimeoutMs: waitMs }),
      onOther: (line) => void process.stderr.write(`${line}\n`),
    });
  } catch (e) {
    // The client's own sentence. No engine can answer there, so it exits as for one that does not.
    if (e instanceof Error && e.name === "SocketPathError") {
      throw new EngineUnavailableError(e.message);
    }
    throw e;
  }
}
