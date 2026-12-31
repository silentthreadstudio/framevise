/**
 * The folder for his films, or the project he took instead: which one, what it is set up for, and the
 * setting up, which is the command's own `install`. Only what he chose is kept, in the app's own
 * data; whether it is set up is read from the folder itself, so one that was deleted is offered again.
 */
import { spawn } from "node:child_process";
import type { EventEmitter } from "node:events";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { SetupHost, SetupWay } from "../../preload/bridge.ts";
import { programIn, said } from "./paths.ts";

export const HOSTS: readonly SetupHost[] = ["claude", "opencode"];
export const HOST_NAMES: Record<SetupHost, string> = {
  claude: "Claude Code",
  opencode: "OpenCode",
};

/** Which chats are on his Mac. */
export const hostsIn = (path: string): SetupHost[] =>
  HOSTS.filter((host) => programIn(host, path) !== undefined);

/** What `folder` is set up for, as `install` wrote it down there. */
export function setUpFor(folder: string): SetupHost[] {
  try {
    const { hosts } = JSON.parse(readFileSync(join(folder, ".fv/install.json"), "utf8"));
    return HOSTS.filter((host) => hosts?.[host] !== undefined);
  } catch {
    return [];
  }
}

const inside = (folder: string): string[] | undefined => {
  try {
    // What the Finder leaves in a folder that was looked at is nothing of his.
    return readdirSync(folder).filter((name) => name !== ".DS_Store" && name !== ".localized");
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "ENOENT" ? [] : undefined;
  }
};

/**
 * In his home, where no cloud copies the many files of a film and his Mac asks nothing, and with
 * no space in it, over which a command can stumble. One that holds something else is let be.
 */
export function suggested(home: string): string {
  const names = ["Framevise", "Framevise-films"];
  const free = names
    .map((name) => join(home, name))
    .find((folder) => setUpFor(folder).length > 0 || inside(folder)?.length === 0);
  return free ?? join(home, "Framevise-films-2");
}

/** What he chose, as it is kept. */
export interface Kept {
  folder?: string;
  project?: string;
  way?: SetupWay;
}

export function readKept(kept: string): Kept {
  try {
    const { folder, project, way } = JSON.parse(readFileSync(kept, "utf8"));
    const isPath = (one: unknown) => typeof one === "string" && one.startsWith("/");
    return {
      ...(isPath(folder) ? { folder } : {}),
      ...(isPath(project) ? { project } : {}),
      ...(way === "folder" || way === "project" || way === "user" ? { way } : {}),
    };
  } catch {
    return {};
  }
}

export function keep(kept: string, more: Kept): void {
  mkdirSync(dirname(kept), { recursive: true, mode: 0o700 });
  writeFileSync(kept, `${JSON.stringify({ ...readKept(kept), ...more })}\n`, { mode: 0o600 });
}

/** Why `folder` cannot be it. In his home itself the team would answer in every folder below. */
export function unfit(folder: string, home: string, way: SetupWay = "folder"): string | undefined {
  if (folder !== home && !home.startsWith(folder === "/" ? "/" : `${folder}/`)) return undefined;
  return way === "project"
    ? "Choose the folder of one project: this one holds everything you have."
    : "Choose a folder of its own: this one holds everything you have.";
}

/** How long the setting up may take: it asks the host its version and writes small files. */
const PREPARE_MS = 60_000;

interface Ended {
  out: string;
  code: number | null;
  late?: true;
}

export function run(
  argv: readonly string[],
  env: NodeJS.ProcessEnv,
  cwd: string,
  most: number,
): Promise<Ended> {
  return new Promise((resolve) => {
    let out = "";
    const [program = "", ...args] = argv;
    const child = spawn(program, args, { cwd, env, stdio: ["ignore", "pipe", "ignore"] });
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      resolve({ out, code: null, late: true });
    }, most);
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (text: string) => {
      out += text;
    });
    // With two @types/node versions installed, a child process loses its events.
    const events = child as unknown as EventEmitter;
    const end = (code: number | null) => {
      clearTimeout(timer);
      resolve({ out, code });
    };
    events.on("error", () => end(null));
    events.on("close", end);
  });
}

/** Why `folder` cannot be made or used; undefined when it is there. */
function madeAt(folder: string, home: string, way: SetupWay): string | undefined {
  const wrong = unfit(folder, home, way);
  if (wrong) return wrong;
  try {
    mkdirSync(folder, { recursive: true });
    return undefined;
  } catch (error) {
    const { code } = error as NodeJS.ErrnoException;
    const at = said(folder, home);
    return code === "ENOSPC"
      ? "Your disk is full. Make some room, then try again."
      : code === "EEXIST" || code === "ENOTDIR"
        ? `Something that is not a folder lies at ${at}. Choose another one.`
        : `Your Mac does not let framevise write to ${at}. Choose another folder.`;
  }
}

function answerIn(out: string): { ok?: unknown; message?: unknown } | undefined {
  try {
    return JSON.parse(out) ?? undefined;
  } catch {
    return undefined;
  }
}

/**
 * Sets framevise up for `host` with `program`: in `folder`, or without one for all his projects.
 * Undefined when that worked, else why not.
 */
export async function prepare(options: {
  program: readonly string[];
  way: SetupWay;
  folder: string | undefined;
  host: SetupHost;
  /** `framevise` alone opens this one from now on. */
  opens: boolean;
  home: string;
  env: NodeJS.ProcessEnv;
}): Promise<string | undefined> {
  const { program, way, folder, host, opens, home, env } = options;
  const wrong = folder && madeAt(folder, home, way);
  if (wrong) return wrong;
  const words = ["install", "--host", host, "--scope", way, "--json"];
  if (folder) words.push("--film", folder);
  if (opens) words.push("--opens");
  const { out, code, late } = await run([...program, ...words], env, folder ?? home, PREPARE_MS);
  // A folder is believed itself; for all his projects the command's own word is needed.
  const answer = answerIn(out);
  const done = folder ? setUpFor(folder).includes(host) : code === 0 && answer?.ok === true;
  if (done) return undefined;
  if (late) return `${HOST_NAMES[host]} did not answer in a minute. Open it once, then try again.`;
  const message = answer?.message;
  if (typeof message === "string" && message.includes("--version failed")) {
    return `${HOST_NAMES[host]} did not start. Open it once in your terminal, then try again.`;
  }
  if (typeof message === "string" && message !== "") {
    return message.replaceAll(`${home}/`, "~/").replace(/\.?$/, ".");
  }
  return folder
    ? `${said(folder, home)} could not be set up. Try again, or choose another folder.`
    : "It could not be set up for all your projects. Try again, or take one of the other ways.";
}
