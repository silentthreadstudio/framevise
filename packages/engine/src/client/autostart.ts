/**
 * Autostart (ADR 001): when no engine answers, the client starts the engine's `serve` detached in
 * the engine home, its output going to `engine.log` there, and waits until it answers. Of
 * clients starting at once, only the one that creates `engine.starting` starts an engine; the
 * others wait for it, also once that client is gone: the file names the engine it started. Should
 * two engines start anyway, the journal takes one writer and the second exits.
 *
 * `ps eww` shows a process's start-up environment to every program of the same user, a film's own
 * code included, so the engine is started without the secrets; it reads them from `secrets.env`.
 *
 * Bun, and so a compiled engine, loads the `.env` files of the folder it starts in by itself, and a
 * film's folder is not the owner's word: `dropDotenv` takes what they name back out. A caller that
 * Bun loaded no `.env` into says the folder is shut, and then the environment is the user's own.
 */
import { spawn } from "node:child_process";
import {
  closeSync,
  mkdirSync,
  openSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
  writeSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { EnginePaths } from "./paths.ts";
import { BUILT } from "./shipped.ts";

/**
 * How long a started engine has to answer, for the command and the app alike. macOS reads all of a
 * new program before its first run, which took 15 s on a busy Mac and once 61 s.
 */
export const START_MS = 120_000;
/** How long an engine that is replaced has to stop. */
export const STOP_MS = 15_000;
/** The longest one client can be busy with a start: a claim older than this counts no more. */
const CLAIM_MS = STOP_MS + START_MS;

export const ELEVENLABS_KEY = "ELEVENLABS_API_KEY";
export const ELEVENLABS_VOICE = "ELEVENLABS_VOICE_ID";

/**
 * Every secret a runner reads: neither the engine the client starts nor any program the engine
 * starts is given one. Here because the client may not import from the rest of the engine; the
 * runners take these names from `jobs/secrets.ts`.
 */
export const SECRET_NAMES: readonly string[] = [ELEVENLABS_KEY, ELEVENLABS_VOICE];

/** Every file Bun may load by itself, whatever `NODE_ENV` says. */
const ENV_FILES = ["", ".development", ".production", ".test"].flatMap((mode) => [
  `.env${mode}`,
  `.env${mode}.local`,
]);

/** A `.env` never changes a variable that is already set, as these two always are. */
const KEPT = new Set(["PATH", "HOME"]);

/**
 * The only dropped variables said by name, matched exactly. Any other word of a `.env` may be a
 * secret standing where a name belongs (an unclosed quote, a `VALUE=` line), and Bun makes a
 * variable of it, so the rest are only counted.
 */
const SAID = new Set([
  ...SECRET_NAMES,
  "FRAMEVISE_ENGINE",
  ...["HTTP_PROXY", "HTTPS_PROXY", "ALL_PROXY", "NO_PROXY"].flatMap((n) => [n, n.toLowerCase()]),
  "SSL_CERT_FILE",
  "SSL_CERT_DIR",
  "NODE_TLS_REJECT_UNAUTHORIZED",
  "NODE_EXTRA_CA_CERTS",
  "NODE_USE_ENV_PROXY",
  "NODE_USE_SYSTEM_CA",
  "NODE_OPTIONS",
  "NODE_PATH",
  "NODE_ENV",
  "NODE_DEBUG",
  "NODE_NO_WARNINGS",
  "BUN_OPTIONS",
  "HYPERFRAMES_NO_TELEMETRY",
  "HYPERFRAMES_CACHE_DIR",
  "HYPERFRAMES_CONFIG_DIR",
  "HYPERFRAMES_FFMPEG_PATH",
  "HYPERFRAMES_FFPROBE_PATH",
  "HYPERFRAMES_PYTHON",
  "HYPERFRAMES_WHISPER_PATH",
  "PRODUCER_BROWSER_GPU_MODE",
  "PRODUCER_FORCE_SCREENSHOT",
  "PRODUCER_HEADLESS_SHELL_PATH",
  "PUPPETEER_EXECUTABLE_PATH",
  "DO_NOT_TRACK",
  "LANG",
  "LC_ALL",
  "LC_CTYPE",
  "TZ",
  "TMPDIR",
  "TMP",
  "TEMP",
  "SHELL",
  "USER",
  "LOGNAME",
]);

/**
 * The words in the working folder's `.env` files, each with the files holding it; none on Node,
 * which loads no `.env` by itself. The files are not parsed as Bun parses them: a name anywhere in
 * one counts, with or without the `-` and `.` a name may hold. Only a regular file or a link to one
 * is read: Bun loads nothing else, and opening a named pipe would wait for its writer. Throws for a
 * file that cannot be read, since what it names is unknown.
 */
function dotenvNames(): Map<string, string[]> {
  const names = new Map<string, string[]>();
  if (!process.versions.bun) return names;
  for (const file of ENV_FILES) {
    const path = join(process.cwd(), file);
    let text: string;
    try {
      if (!statSync(path).isFile()) continue;
      text = readFileSync(path, "utf8");
    } catch (e) {
      const { code } = e as NodeJS.ErrnoException;
      if (code === "ENOENT") continue;
      throw new Error(
        `${path} cannot be read (${code}), so what it names is unknown: make it readable ` +
          "(chmod u+r), remove it, or run from another folder",
      );
    }
    const words = [...text.split(/[^A-Za-z0-9_]+/), ...text.split(/[^A-Za-z0-9_.-]+/)];
    for (const name of new Set(words)) names.set(name, [...(names.get(name) ?? []), path]);
  }
  return names;
}

/**
 * Deletes from `env` every variable that a `.env` file in the working folder names: a key, a
 * program to run, a proxy, anything. A file's value cannot be told from an exported one. Returns a
 * line naming those in `SAID`, counting the others and naming the files, so that it never holds a
 * value and stays short; nothing when none was deleted. Throws for `FRAMEVISE_HOME`, which without
 * it would silently be another folder.
 */
export function dropDotenv(env: NodeJS.ProcessEnv): string | undefined {
  const names = dotenvNames();
  const home = names.get("FRAMEVISE_HOME");
  if (home && env.FRAMEVISE_HOME) {
    throw new Error(
      `${home[0]} names FRAMEVISE_HOME, which framevise does not take from a .env: take it out ` +
        "of the file, or run from another folder",
    );
  }
  const said: string[] = [];
  const files = new Set<string>();
  let others = 0;
  for (const [name, paths] of names) {
    // Own only: every object also has a `constructor` and a `toString`.
    if (KEPT.has(name) || !Object.hasOwn(env, name)) continue;
    delete env[name];
    if (SAID.has(name)) said.push(name);
    else others++;
    for (const path of paths) files.add(path);
  }
  if (files.size === 0) return undefined;
  const count = `${others} ${said.length ? "other" : "variable"}${others === 1 ? "" : "s"}`;
  const what = [said.join(", "), others ? count : ""].filter(Boolean).join(" and ");
  return (
    `dropped, since a .env gives framevise no setting: ${what} ` +
    `(named in ${[...files].join(" and ")})`
  );
}

/**
 * The command that starts the engine: `FRAMEVISE_ENGINE` (a compiled binary) when set, else this
 * very program when it is compiled, else this runtime running the engine's `main.ts`. A `.env`
 * naming `FRAMEVISE_ENGINE` counts only when the folder is not shut (`folderShut`).
 */
export function engineCommand(env: NodeJS.ProcessEnv = process.env, folderShut = false): string[] {
  let named: boolean;
  try {
    named = !folderShut && dotenvNames().has("FRAMEVISE_ENGINE");
  } catch {
    // An unreadable file may name it. `startEngine` rejects for it, and a throw here would keep
    // the claim.
    named = true;
  }
  if (env.FRAMEVISE_ENGINE && !named) return [env.FRAMEVISE_ENGINE, "serve"];
  if (BUILT) return [process.execPath, "serve"];
  return [process.execPath, fileURLToPath(new URL("../main.ts", import.meta.url)), "serve"];
}

/**
 * Claims the right to start the engine by creating `engine.starting`; false when another client
 * holds it. The file names who is starting: the client, then the engine it started (`nameStart`).
 * A claim whose process is gone is taken over, and so is one that is too old or that names `over`,
 * an engine known to be there already. The claimer removes the file once its engine answers.
 */
export function claimStart(paths: EnginePaths, over?: number): boolean {
  mkdirSync(paths.home, { recursive: true, mode: 0o700 });
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      writeFileSync(paths.starting, `${process.pid}`, { flag: "wx", mode: 0o600 });
      return true;
    } catch (e) {
      if ((e as { code?: unknown }).code !== "EEXIST") throw e;
    }
    try {
      const pid = Number(readFileSync(paths.starting, "utf8"));
      const young = Date.now() - statSync(paths.starting).mtimeMs < CLAIM_MS;
      if (young && pid !== over && !gone(pid)) return false;
      rmSync(paths.starting, { force: true });
    } catch {
      // Removed meanwhile by its claimer: try to claim it again.
    }
  }
  return false;
}

/** Writes into the claim that the engine `pid` is what is starting. */
export function nameStart(paths: EnginePaths, pid: number): void {
  writeFileSync(paths.starting, `${pid}`, { mode: 0o600 });
}

/** Whether no process has the number; false of a claim that names none (yet, or an older client's). */
function gone(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return false;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "ESRCH";
  }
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
 * process's environment without `SECRET_NAMES` and, unless the folder is shut (`folderShut`),
 * without what `dropDotenv` takes, and starts in the engine home, so it loads no film's `.env` or
 * `bunfig.toml`. What was dropped is said in `engine.log`. `started` hears its process.
 */
export function startEngine(
  argv: readonly string[],
  paths: EnginePaths,
  folderShut = false,
  started?: (pid: number) => void,
): Promise<never> {
  const [program = "", ...args] = argv;
  // A relative path means this folder, not the engine home the engine starts in.
  const command = program.includes("/") ? resolve(program) : program;
  const home = resolve(paths.home);
  const env: NodeJS.ProcessEnv = { ...process.env };
  let dropped: string | undefined;
  try {
    dropped = folderShut ? undefined : dropDotenv(env);
  } catch (e) {
    // Rejected, not thrown, so that the client gives up its claim to start the engine.
    return Promise.reject(e);
  }
  env.FRAMEVISE_HOME = home;
  for (const name of SECRET_NAMES) delete env[name];
  mkdirSync(paths.home, { recursive: true, mode: 0o700 });
  const log = openSync(paths.log, "a", 0o600);
  if (dropped) writeSync(log, `framevise engine: ${dropped}\n`);
  try {
    const child = spawn(command, args, {
      cwd: home,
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
    if (child.pid !== undefined) started?.(child.pid);
    return failed;
  } finally {
    closeSync(log);
  }
}
