/**
 * Starts the engine for the page's one button, the way the command does it: the engine client's
 * `connect`, which first asks whether one answers, lets only one client start one, and starts it
 * detached, in its home, without the secrets in its environment. So there is never a second engine.
 * The page says nothing about what to run.
 */
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, isAbsolute, join } from "node:path";
import { connect, engineHome, RUN_FLAGS } from "@framevise/engine/client";
import type { IpcMainInvokeEvent, WebContents } from "electron";

/** Where programs are installed that an app opened from the Finder does not have on its PATH. */
const MORE_PATH = ["/opt/homebrew/bin", "/usr/local/bin"];

export interface EngineSources {
  /** The app's folder: in a source checkout the engine is its neighbour. */
  appPath: string;
  /** The bundle's resources, where a built engine would be. */
  resources: string | undefined;
  env?: NodeJS.ProcessEnv;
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

/** Answers once an engine does; false when none did. Asked again meanwhile, it waits on the same. */
export function engineStarter(
  sources: EngineSources,
  connected: typeof connect = connect,
): () => Promise<boolean> {
  let pending: Promise<boolean> | undefined;
  const run = async () => {
    const env = sources.env ?? process.env;
    const engine = engineFor(sources);
    // The engine inherits this PATH, and renders with what it finds there.
    const path = (env.PATH ?? "").split(delimiter);
    env.PATH = [...path, ...MORE_PATH.filter((folder) => !path.includes(folder))].join(delimiter);
    try {
      await connected({
        home: engineHome(env),
        ...(engine ? { engine } : { autostart: false }),
        startTimeoutMs: 15_000,
      });
      return true;
    } catch (error) {
      console.error(
        `framevise: the engine did not start: ${error instanceof Error ? error.message : error}`,
      );
      return false;
    }
  };
  return () => {
    pending ??= run().finally(() => {
      pending = undefined;
    });
    return pending;
  };
}

/** Answers the start channel: only the window's own main frame starts anything. */
export function startHandler(
  contents: Pick<WebContents, "mainFrame">,
  start: () => Promise<boolean>,
): (event: Pick<IpcMainInvokeEvent, "senderFrame">) => Promise<boolean> {
  return async (event) => (event.senderFrame === contents.mainFrame ? start() : false);
}
