/**
 * Autostart (ADR 001): when no engine answers, the client starts `framevise engine serve`
 * detached, its output going to `engine.log` in the engine home, and waits until it answers. Of
 * clients starting at once, only the one that creates `engine.starting` starts an engine; the
 * others wait for it. Should two engines start anyway, the journal takes one writer and the
 * second exits.
 *
 * `ps eww` shows a process's start-up environment to every program of the same user, a film's own
 * code included, so the engine is started without the secrets; it reads them from `secrets.env`.
 */
import { spawn } from "node:child_process";
import { closeSync, mkdirSync, openSync, rmSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { EnginePaths } from "./paths.ts";

export const ELEVENLABS_KEY = "ELEVENLABS_API_KEY";
export const ELEVENLABS_VOICE = "ELEVENLABS_VOICE_ID";

/**
 * Every secret a runner reads: neither the engine the client starts nor any program the engine
 * starts is given one. Here because the client may not import from the rest of the engine; the
 * runners take these names from `jobs/secrets.ts`.
 */
export const SECRET_NAMES: readonly string[] = [ELEVENLABS_KEY, ELEVENLABS_VOICE];

/**
 * The command that starts the engine: `FRAMEVISE_ENGINE` (the compiled binary) when set, else
 * this runtime running the engine's `main.ts`.
 */
export function engineCommand(env: NodeJS.ProcessEnv = process.env): string[] {
  if (env.FRAMEVISE_ENGINE) return [env.FRAMEVISE_ENGINE, "serve"];
  return [process.execPath, fileURLToPath(new URL("../main.ts", import.meta.url)), "serve"];
}

/**
 * Claims the right to start the engine by creating `engine.starting`; false when another client
 * holds it. A claim older than `staleMs` belongs to a client that died while starting, and is
 * taken over. The claimer removes the file once its engine answers or its wait ends.
 */
export function claimStart(paths: EnginePaths, staleMs: number): boolean {
  mkdirSync(paths.home, { recursive: true, mode: 0o700 });
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      closeSync(openSync(paths.starting, "wx", 0o600));
      return true;
    } catch (e) {
      if ((e as { code?: unknown }).code !== "EEXIST") throw e;
    }
    try {
      if (Date.now() - statSync(paths.starting).mtimeMs < staleMs) return false;
      rmSync(paths.starting, { force: true });
    } catch {
      // Removed meanwhile by its claimer: try to claim it again.
    }
  }
  return false;
}

/** The spawned child's events; with two @types/node versions installed, ChildProcess loses them. */
interface ChildEvents {
  once(event: "error", listener: (error: Error) => void): void;
  once(event: "exit", listener: (code: number | null, signal: string | null) => void): void;
}

/** The started engine ended (or never started) before the client stopped waiting for it. */
export class EngineExitedError extends Error {
  override name = "EngineExitedError";
}

/**
 * Starts the engine detached from this process, so it outlives the client. Returns a promise
 * that rejects with `EngineExitedError` if the command could not start or once it exits; an
 * engine that answers keeps running, so the caller stops listening by then. The engine gets this
 * process's environment without `SECRET_NAMES`.
 */
export function startEngine(argv: readonly string[], paths: EnginePaths): Promise<never> {
  const [command = "", ...args] = argv;
  mkdirSync(paths.home, { recursive: true, mode: 0o700 });
  const log = openSync(paths.log, "a", 0o600);
  const env: NodeJS.ProcessEnv = { ...process.env, FRAMEVISE_HOME: paths.home };
  for (const name of SECRET_NAMES) delete env[name];
  try {
    const child = spawn(command, args, {
      detached: true,
      stdio: ["ignore", log, log],
      env,
    });
    const events = child as unknown as ChildEvents;
    const failed = new Promise<never>((_, reject) => {
      events.once("error", (e) =>
        reject(
          new EngineExitedError(`could not start the engine (${argv.join(" ")}): ${e.message}`),
        ),
      );
      events.once("exit", (code, signal) =>
        reject(
          new EngineExitedError(
            `the engine (${argv.join(" ")}) exited with ${signal ?? `code ${code}`}`,
          ),
        ),
      );
    });
    child.unref();
    return failed;
  } finally {
    closeSync(log);
  }
}
