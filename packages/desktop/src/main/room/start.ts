/**
 * Starts the engine when a built app opens and for the page's one button, the way the command does
 * it: the engine client's `connect`, which first asks whether one answers, lets only one client
 * start one, and starts it detached, in its home, without the secrets in its environment. So there
 * is never a second engine. The page says nothing about what to run.
 *
 * A start always ends. A framevise that takes the connection and never answers is left as it is:
 * nothing is started beside it and nothing is stopped.
 */
import { appendFileSync, existsSync } from "node:fs";
import { request } from "node:http";
import { homedir } from "node:os";
import { delimiter, isAbsolute, join } from "node:path";
import { connect, engineHome, enginePaths, RUN_FLAGS, START_MS } from "@framevise/engine/client";
import type { IpcMainInvokeEvent, WebContents } from "electron";
import type { StartResult } from "../../preload/bridge.ts";
import { loginShellPath } from "./login-path.ts";

/** Where programs are installed that an app opened from the Finder does not have on its PATH. */
const MORE_PATH = ["/opt/homebrew/bin", "/usr/local/bin"];

export interface EngineSources {
  /** The app's folder: in a source checkout the engine is its neighbour. */
  appPath: string;
  /** The bundle's resources, where a built app holds its program. */
  resources: string | undefined;
  env?: NodeJS.ProcessEnv;
  /** The PATH of the user's login shell; asked once. */
  loginPath?: (env: NodeJS.ProcessEnv) => Promise<string | undefined>;
}

/** The program a built app holds, in the folder `bun run pack` makes; undefined from a checkout. */
export function ownProgram(
  { resources }: Pick<EngineSources, "resources">,
  exists: (path: string) => boolean = existsSync,
): string | undefined {
  const program = resources && join(resources, "framevise/bin/framevise");
  return program && exists(program) ? program : undefined;
}

/**
 * The command that starts the engine: `FRAMEVISE_ENGINE` as for the command itself, else the program
 * the app holds, else, from a source checkout, its `main.ts` on Bun. Undefined when there is
 * none to run.
 */
export function engineFor(
  { appPath, resources, env = process.env }: EngineSources,
  exists: (path: string) => boolean = existsSync,
): string[] | undefined {
  const named = env.FRAMEVISE_ENGINE;
  if (named) return isAbsolute(named) ? [named, "serve"] : undefined;
  const own = ownProgram({ resources }, exists);
  if (own) return [own, "serve"];
  const main = join(appPath, "../engine/src/main.ts");
  if (!exists(main)) return undefined;
  const bun = [
    ...(env.PATH ?? "").split(delimiter).filter(isAbsolute),
    join(homedir(), ".bun/bin"),
    ...MORE_PATH,
  ]
    .map((folder) => join(folder, "bun"))
    .find(exists);
  return bun ? [bun, ...RUN_FLAGS, main, "serve"] : undefined;
}

/** What runs a command of framevise itself: the same program without `serve`, else the checkout's. */
export function commandFor(engine: readonly string[] | undefined): string[] | undefined {
  return engine
    ?.slice(0, -1)
    .map((word) =>
      word.endsWith("/engine/src/main.ts")
        ? word.replace(/engine(?=\/src\/main\.ts$)/, "cli")
        : word,
    );
}

/**
 * How long one request has, how long a started engine has to answer, as for the command, and how
 * long the whole start has.
 */
export const LIMITS = { request: 15_000, engine: START_MS, start: START_MS + 40_000 };

const LATE = "It did not answer in the time it had.";

/** Why a start failed, in one sentence for the person. The error itself goes to the log. */
export function whyFailed(error: unknown): string {
  const { name, message, code } = error as NodeJS.ErrnoException;
  if (code === "ENOSPC") return "Your disk is full.";
  if (code === "EACCES" || code === "EPERM" || code === "EROFS")
    return "Your Mac did not let it write to the folder where it keeps its files.";
  if (code === "ENOTDIR" || code === "EEXIST")
    return "Something else lies where its folder belongs.";
  if (name === "SocketPathError") return "The folder where it keeps its files has too long a path.";
  if (/could not start the engine/.test(message)) return "Your Mac did not open its program.";
  if (/before it answered/.test(message)) return "Its program closed again as soon as it opened.";
  if (/does not stop/.test(message)) return "The version that ran before does not stop.";
  return LATE;
}

/**
 * What is on the engine's socket: an answer, nobody, or one that took the connection and said
 * nothing within the limit.
 */
function heard(socket: string, limitMs: number): Promise<"answer" | "nobody" | "silent"> {
  return new Promise((resolve) => {
    const asked = request({ socketPath: socket, path: "/v0/info" });
    const end = (what: "answer" | "nobody" | "silent") => {
      clearTimeout(timer);
      resolve(what);
      asked.destroy();
    };
    const timer = setTimeout(() => end("silent"), limitMs);
    // With two @types/node versions installed, ClientRequest loses its events.
    const events = asked as unknown as { on(event: string, listener: () => void): void };
    events.on("response", () => end("answer"));
    events.on("error", () => end("nobody"));
    asked.end();
  });
}

/** `answer`, or that it failed once the limit is over. What was still being asked is left unanswered. */
async function within(answer: Promise<StartResult>, limitMs: number): Promise<StartResult> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<StartResult>((resolve) => {
    timer = setTimeout(() => resolve({ failed: LATE }), limitMs);
  });
  try {
    return await Promise.race([answer, late]);
  } finally {
    clearTimeout(timer);
  }
}

/** Answers how the start ended, always. Asked again meanwhile, it waits on the same. */
export function engineStarter(
  sources: EngineSources,
  connected: typeof connect = connect,
  limits = LIMITS,
): () => Promise<StartResult> {
  let pending: Promise<StartResult> | undefined;
  /** The answer of the first asking, also when there was none. */
  let shell: Promise<string | undefined> | undefined;
  const { loginPath = loginShellPath } = sources;
  const run = async (): Promise<StartResult> => {
    const env = sources.env ?? process.env;
    // The engine inherits this PATH: it looks for tools there, installs and renders with them.
    shell ??= loginPath(env).catch(() => undefined);
    const theirs = (await shell)?.split(delimiter) ?? [];
    const path = [...theirs, ...(env.PATH ?? "").split(delimiter), ...MORE_PATH];
    env.PATH = [...new Set(path.filter(Boolean))].join(delimiter);
    const engine = engineFor(sources);
    const home = engineHome(env);
    const paths = enginePaths(home);
    /** An app opened from the Finder has nowhere else to say it. */
    const log = (line: string) => {
      console.error(`framevise: ${line}`);
      try {
        appendFileSync(paths.log, `framevise app: ${line}\n`, { mode: 0o600 });
      } catch {}
    };
    // One from a checkout or a script may differ from what runs without being newer.
    const own = engine !== undefined && engine[0] === ownProgram(sources);
    try {
      if ((await heard(paths.socket, limits.request)) === "silent") {
        log("the engine does not answer; nothing was started");
        return "silent";
      }
      await connected({
        home,
        ...(engine ? { engine } : { autostart: false }),
        startTimeoutMs: limits.engine,
        ...(own ? { onOther: log } : {}),
      });
      return "answered";
    } catch (error) {
      log(`the engine did not start: ${error instanceof Error ? error.message : error}`);
      return { failed: whyFailed(error) };
    }
  };
  return () => {
    pending ??= within(run(), limits.start).finally(() => {
      pending = undefined;
    });
    return pending;
  };
}

/** Answers the start channel: only the window's own main frame starts anything. */
export function startHandler(
  contents: Pick<WebContents, "mainFrame">,
  start: () => Promise<StartResult>,
): (event: Pick<IpcMainInvokeEvent, "senderFrame">) => Promise<StartResult> {
  return async (event) =>
    event.senderFrame === contents.mainFrame
      ? start()
      : { failed: "Only the window may start it." };
}
