/**
 * How a command reaches its film and the engine: the film folder from `--film` or by walking up to
 * a `film.json`, and a client of the engine in `FRAMEVISE_HOME`, started when none answers.
 */
import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import {
  connect,
  type EngineClient,
  EngineUnavailableError,
  engineHome,
  enginePaths,
} from "@framevise/engine/client";
import { UsageError } from "../output/index.ts";

/** macOS keeps a Unix socket path in 104 bytes, its closing NUL included. */
export const SOCKET_PATH_MAX = 103;

/**
 * The film folder, absolute: `flag` resolved against `cwd`, else the nearest folder at or above
 * `cwd` holding a `film.json`. An empty `--film=` is refused rather than read as `cwd`. The engine
 * checks the folder is a registered film.
 */
export function findFilm(flag: string | undefined, cwd: string = process.cwd()): string {
  if (flag === "") throw new UsageError("--film needs a folder: pass --film <dir>");
  if (flag !== undefined) return resolve(cwd, flag);
  for (let dir = resolve(cwd); ; dir = dirname(dir)) {
    if (existsSync(join(dir, "film.json"))) return dir;
    if (dirname(dir) === dir) break;
  }
  throw new UsageError(`no film.json in ${cwd} or any folder above it: pass --film <dir>`);
}

/**
 * A client of the engine in this process's engine home (`FRAMEVISE_HOME`), started when none
 * answers: `FRAMEVISE_ENGINE` when set, else the engine's `main.ts` on this runtime.
 */
export async function linkEngine(): Promise<EngineClient> {
  const paths = enginePaths(engineHome());
  const bytes = Buffer.byteLength(paths.socket);
  if (bytes > SOCKET_PATH_MAX) {
    throw new EngineUnavailableError(
      `the engine socket ${paths.socket} is ${bytes} bytes, over macOS's ${SOCKET_PATH_MAX}: ` +
        "set FRAMEVISE_HOME to a shorter folder",
    );
  }
  return connect({ home: paths.home });
}
