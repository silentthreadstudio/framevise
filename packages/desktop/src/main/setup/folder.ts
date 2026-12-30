/**
 * The folder for his films: which one, what it is set up for, and the setting up, which is the
 * command's own `install`. Only the folder he chose is kept, in the app's own data; whether it is
 * set up is read from the folder itself, so one that was deleted is offered again.
 */
import { spawn } from "node:child_process";
import type { EventEmitter } from "node:events";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { SetupHost } from "../../preload/bridge.ts";
import { programIn, said } from "./paths.ts";

const HOSTS: readonly SetupHost[] = ["claude", "opencode"];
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

export function readFolder(kept: string): string | undefined {
  try {
    const { folder } = JSON.parse(readFileSync(kept, "utf8"));
    return typeof folder === "string" && folder.startsWith("/") ? folder : undefined;
  } catch {
    return undefined;
  }
}

export function keepFolder(kept: string, folder: string): void {
  mkdirSync(dirname(kept), { recursive: true, mode: 0o700 });
  writeFileSync(kept, `${JSON.stringify({ folder })}\n`, { mode: 0o600 });
}

/** Why `folder` cannot be it. In his home itself the team would answer in every folder below. */
export function unfit(folder: string, home: string): string | undefined {
  return folder === home || home.startsWith(folder === "/" ? "/" : `${folder}/`)
    ? "Choose a folder of its own: this one holds everything you have."
    : undefined;
}

/** How long the setting up may take: it asks the host its version and writes small files. */
const PREPARE_MS = 60_000;

interface Ended {
  out: string;
  code: number | null;
  late?: true;
}

function run(argv: readonly string[], env: NodeJS.ProcessEnv, cwd: string): Promise<Ended> {
  return new Promise((resolve) => {
    let out = "";
    const [program = "", ...args] = argv;
    const child = spawn(program, args, { cwd, env, stdio: ["ignore", "pipe", "ignore"] });
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      resolve({ out, code: null, late: true });
    }, PREPARE_MS);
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

/** Sets `folder` up for `host` with `program`. Undefined when that worked, else why not. */
export async function prepareFolder(options: {
  program: readonly string[];
  folder: string;
  host: SetupHost;
  home: string;
  env: NodeJS.ProcessEnv;
}): Promise<string | undefined> {
  const { program, folder, host, home, env } = options;
  const at = said(folder, home);
  const wrong = unfit(folder, home);
  if (wrong) return wrong;
  try {
    mkdirSync(folder, { recursive: true });
  } catch (error) {
    const { code } = error as NodeJS.ErrnoException;
    return code === "ENOSPC"
      ? "Your disk is full. Make some room, then try again."
      : code === "EEXIST" || code === "ENOTDIR"
        ? `Something that is not a folder lies at ${at}. Choose another one.`
        : `Your Mac does not let framevise write to ${at}. Choose another folder.`;
  }
  const words = ["install", "--host", host, "--film", folder, "--json"];
  const { out, late } = await run([...program, ...words], env, folder);
  if (setUpFor(folder).includes(host)) return undefined;
  if (late) return `${HOST_NAMES[host]} did not answer in a minute. Open it once, then try again.`;
  try {
    const { message } = JSON.parse(out) as { message?: unknown };
    if (typeof message === "string" && message.includes("--version failed")) {
      return `${HOST_NAMES[host]} did not start. Open it once in your terminal, then try again.`;
    }
    if (typeof message === "string" && message !== "") {
      return message.replaceAll(`${home}/`, "~/").replace(/\.?$/, ".");
    }
  } catch {}
  return `${at} could not be set up. Try again, or choose another folder.`;
}
