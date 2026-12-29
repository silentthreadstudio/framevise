/**
 * The engine home: one folder per user holding the journal (D3), the socket, the lock file, the
 * film registry and the gate page's session token. `FRAMEVISE_HOME` moves it (tests never touch
 * the real one).
 */
import { homedir } from "node:os";
import { join } from "node:path";

export const DEFAULT_HOME = join(homedir(), "Library", "Application Support", "framevise");

/** The engine home this process uses: `FRAMEVISE_HOME` when set, else the user's default. */
export function engineHome(env: NodeJS.ProcessEnv = process.env): string {
  return env.FRAMEVISE_HOME || DEFAULT_HOME;
}

export interface EnginePaths {
  home: string;
  journal: string;
  /** The Unix socket the API answers on. */
  socket: string;
  /** Written once the engine answers: its PID, protocol, version, binary, code (`ownCode`) and page port. */
  lock: string;
  /** The films the engine knows (`writeRegistry`). */
  registry: string;
  /** The gate page's per-session token, mode 0600. */
  token: string;
  /** Where an autostarted engine writes its stdout and stderr. */
  log: string;
  /** Held by the one client starting the engine (autostart). */
  starting: string;
}

export function enginePaths(home: string = engineHome()): EnginePaths {
  return {
    home,
    journal: join(home, "journal.sqlite"),
    socket: join(home, "engine.sock"),
    lock: join(home, "engine.lock"),
    registry: join(home, "films.json"),
    token: join(home, "page.token"),
    log: join(home, "engine.log"),
    starting: join(home, "engine.starting"),
  };
}

/** Where the film libraries that the user installed are kept, once for every film. */
export const librariesFolder = (home: string): string => join(home, "libraries");
