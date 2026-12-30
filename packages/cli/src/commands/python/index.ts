/**
 * `framevise python <script> [its words]`: runs a script of the video, or one that an installed
 * skill brought, in the environment of framevise's audio tools, which holds numpy and scipy. All
 * that follows the script is the script's own. Nothing is installed or downloaded by it.
 */
import { spawn } from "node:child_process";
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { basename, delimiter, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { audioTools, engineHome, withTools } from "@framevise/engine/client";
import { InstallRecord } from "@framevise/spec";
import { findFilm } from "../../engine-link/index.ts";
import type { Command } from "../../main.ts";
import { EXIT, UsageError } from "../../output/index.ts";

const USAGE = "<script.py> [its own words ...]";
/** For the tools command, which names this folder. */
export const TOOLS = audioTools(engineHome());

/** Every script that `framevise install` wrote for the folder `cwd` lies in, or for the user. */
export function installedScripts(cwd: string, home: string = homedir()): string[] {
  const bases: string[] = [];
  for (let dir = resolve(cwd); ; dir = dirname(dir)) {
    bases.push(dir);
    if (dirname(dir) === dir) break;
  }
  return [...new Set([...bases, home])].flatMap((base) => {
    const file = join(base, ".fv", "install.json");
    if (!existsSync(file)) return [];
    let record: InstallRecord;
    try {
      record = InstallRecord.parse(JSON.parse(readFileSync(file, "utf8")));
    } catch {
      return [];
    }
    return Object.values(record.hosts).flatMap(({ root = base, files }) =>
      files.flatMap(({ path }) => (path.endsWith(".py") ? [join(root, path)] : [])),
    );
  });
}

/** The child's events; with two @types/node versions installed, ChildProcess loses them. */
interface ChildEvents {
  once(event: "error", listener: (error: NodeJS.ErrnoException) => void): void;
  once(event: "exit", listener: (code: number | null) => void): void;
}

const real = (path: string) => {
  try {
    return realpathSync.native(path);
  } catch {
    return undefined;
  }
};

/** The script `typed` means: a file of the video, or an installed one by the end of its path. */
export function scriptOf(typed: string, cwd: string, installed: readonly string[]): string {
  const at = resolve(cwd, typed);
  const found = real(at);
  if (found === undefined) {
    const own = installed.find((path) => !isAbsolute(typed) && path.endsWith(`${sep}${typed}`));
    if (own && existsSync(own)) return own;
    const names = [...new Set(installed.map((path) => basename(path)))].sort().join(", ");
    throw new UsageError(
      `there is no script ${typed} here${names ? `. The skills bring ${names}` : ""}`,
    );
  }
  if (installed.some((path) => real(path) === found)) return found;
  let film: string | undefined;
  try {
    film = real(findFilm(undefined, dirname(found)));
  } catch {}
  if (film === undefined || relative(film, found).startsWith("..")) {
    throw new UsageError(
      `${typed} lies in no video and in no installed skill, so it is not run: put it in the folder of the video`,
    );
  }
  return found;
}

/** What brings uv, Python and the packages. It asks a person, so an agent cannot run it. */
const INSTALL = "framevise tools install uv";

/** Why no script can run here, and what to do. */
function missing(tools: string): string | undefined {
  if (existsSync(join(tools, ".venv"))) return undefined;
  return (
    "The audio tools are not installed, so no script can run, and nothing was downloaded. They bring " +
    `numpy and scipy, about 120 MB. Ask the user to run this in a terminal: ${INSTALL}`
  );
}

/** What `uv` is found and run with: the user's environment, our tools, and the skills' modules. */
function environment(folders: readonly string[]): NodeJS.ProcessEnv {
  return {
    ...withTools(process.env, engineHome()),
    // A skill's folder holds what was installed and nothing else.
    PYTHONDONTWRITEBYTECODE: "1",
    // So that a script of the video may build on one of a skill: `from made import click`.
    PYTHONPATH: folders.join(delimiter),
  };
}

const python: Command = {
  usage: USAGE,
  passes: true,
  run: async ({ positionals }) => {
    const [typed, ...words] = positionals;
    if (typed === undefined) throw new UsageError(`framevise python ${USAGE}`);
    const cwd = process.cwd();
    const installed = installedScripts(cwd);
    const script = scriptOf(typed, cwd, installed);
    const tools = audioTools(engineHome());
    const why = missing(tools);
    if (why) return { body: { error: "missing", message: why }, exit: EXIT.misses, text: [why] };
    const own = [...new Set(installed.map(dirname))];
    const child = spawn(
      "uv",
      ["run", "--no-sync", "--offline", "--project", tools, "python", script, ...words],
      { stdio: "inherit", env: environment(own) },
    );
    const stop = (signal: NodeJS.Signals) => child.kill(signal);
    for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) process.on(signal, stop);
    const events = child as unknown as ChildEvents;
    return new Promise((done, failed) => {
      events.once("error", (e) =>
        failed(
          e.code === "ENOENT"
            ? new Error(
                `uv is not installed, which runs the scripts: run ${INSTALL}, then this again`,
              )
            : e,
        ),
      );
      events.once("exit", (code) => done({ body: null, quiet: true, exit: code ?? EXIT.internal }));
    });
  },
};

export default python;
