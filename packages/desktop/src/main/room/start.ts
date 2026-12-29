/**
 * Starts the engine for the page's one button, the way the command does it: the engine client's
 * `connect`, which first asks whether one answers, lets only one client start one, and starts it
 * detached, in its home, without the secrets in its environment. So there is never a second engine.
 * The page says nothing about what to run.
 *
 * A start always ends. A framevise that takes the connection and never answers is left as it is:
 * nothing is started beside it and nothing is stopped.
 */
import { existsSync } from "node:fs";
import { request } from "node:http";
import { homedir } from "node:os";
import { delimiter, isAbsolute, join } from "node:path";
import { connect, engineHome, enginePaths, RUN_FLAGS } from "@framevise/engine/client";
import type { IpcMainInvokeEvent, WebContents } from "electron";
import type { StartResult } from "../../preload/bridge.ts";
import { loginShellPath } from "./login-path.ts";

/** Where programs are installed that an app opened from the Finder does not have on its PATH. */
const MORE_PATH = ["/opt/homebrew/bin", "/usr/local/bin"];

export interface EngineSources {
  /** The app's folder: in a source checkout the engine is its neighbour. */
  appPath: string;
  /** The bundle's resources, where a built engine would be. */
  resources: string | undefined;
  env?: NodeJS.ProcessEnv;
  /** The PATH of the user's login shell; asked once. */
  loginPath?: (env: NodeJS.ProcessEnv) => Promise<string | undefined>;
}

/**
 * The command that starts the engine: `FRAMEVISE_ENGINE` as for the command itself, else an engine
 * built into the app, else, from a source checkout, its `main.ts` on Bun. Undefined when there is
 * none to run.
 */
export function engineFor(
  { appPath, resources, env = process.env }: EngineSources,
  exists: (path: string) => boolean = existsSync,
): string[] | undefined {
  const named = env.FRAMEVISE_ENGINE;
  if (named) return isAbsolute(named) ? [named, "serve"] : undefined;
  const built = resources && join(resources, "framevise-engine");
  if (built && exists(built)) return [built, "serve"];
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

/** How long one request has, and how long the whole start has. A slow engine is within both. */
export const LIMITS = { request: 15_000, start: 20_000 };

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

/** `answer`, or "failed" once the limit is over. What was still being asked is left unanswered. */
async function within(answer: Promise<StartResult>, limitMs: number): Promise<StartResult> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<StartResult>((resolve) => {
    timer = setTimeout(() => resolve("failed"), limitMs);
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
    try {
      if ((await heard(enginePaths(home).socket, limits.request)) === "silent") {
        console.error("framevise: the engine does not answer; nothing was started");
        return "silent";
      }
      await connected({
        home,
        ...(engine ? { engine } : { autostart: false }),
        startTimeoutMs: 15_000,
      });
      return "answered";
    } catch (error) {
      console.error(
        `framevise: the engine did not start: ${error instanceof Error ? error.message : error}`,
      );
      return "failed";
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
  return async (event) => (event.senderFrame === contents.mainFrame ? start() : "failed");
}
