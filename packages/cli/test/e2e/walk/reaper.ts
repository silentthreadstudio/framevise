/**
 * Cleans up after the walk, however it ends. The walk starts this file as a process of its own
 * group and holds its stdin open: when stdin closes, because the walk finished, failed or was
 * killed, what the walk started is stopped and its folder removed.
 *
 * A process is the walk's only when its own environment says so: it holds the walk's mark (`MARK`
 * set to the walk's folder), or a `TMPDIR` inside that folder. The walk sets both and what it
 * starts inherits them, except Chrome: the renderer starts it with a new environment that keeps
 * `TMPDIR` and drops the mark. A recorded PID is never trusted, and a program that only names a
 * file of the folder (a `tail` on a log) is left alone. macOS does not show the environment of
 * Apple's own programs (`sh`, `du`, `ps`): the walk leaves none of those running. Killing this
 * file too leaves whatever was running.
 */
import { execFileSync } from "node:child_process";
import { rmSync } from "node:fs";

export const MARK = "FV_WALK_ROOT";

export interface Own {
  pid: number;
  /** The command line, then the environment, as `ps` prints them. */
  command: string;
}

/** The running processes the walk in `root` started, this one left out. */
export function mine(root: string): Own[] {
  // No environment for `ps`, so it never lists itself.
  const out = execFileSync("/bin/ps", ["axeww", "-o", "pid=,command="], {
    env: {},
    encoding: "utf8",
    maxBuffer: 1 << 26,
  });
  const mark = ` ${MARK}=${root} `;
  return out.split("\n").flatMap((line) => {
    const [, pid, command] = /^\s*(\d+) (.*)$/.exec(line) ?? [];
    if (!command || !(`${command} `.includes(mark) || tmpInside(root, command))) return [];
    return Number(pid) === process.pid ? [] : [{ pid: Number(pid), command }];
  });
}

/** The same folder is `/var/…` to one process and `/private/var/…` to another on macOS. */
const bare = (path: string) => path.replace(/^\/private(?=\/)/, "");

/** Whether the environment's `TMPDIR` lies in `root`: a folder that only starts alike does not. */
function tmpInside(root: string, command: string): boolean {
  const [, tmp] = / TMPDIR=(\S+)/.exec(command) ?? [];
  return tmp !== undefined && bare(tmp).startsWith(`${bare(root)}/`);
}

export const isEngine = ({ command }: Own) =>
  /\/engine\/(?:src\/main|test\/helpers\/earlier)\.ts serve( |$)/.test(command);

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function signal(processes: Own[], name: NodeJS.Signals): void {
  for (const { pid } of processes) {
    try {
      process.kill(pid, name);
    } catch {}
  }
}

export async function cleanUp(root: string): Promise<void> {
  // The commands first, so that none starts another engine behind our back.
  signal(
    mine(root).filter((p) => !isEngine(p)),
    "SIGKILL",
  );
  // The engine is asked to stop, so that it ends its jobs itself.
  signal(mine(root).filter(isEngine), "SIGTERM");
  for (let i = 0; i < 50 && mine(root).some(isEngine); i++) await sleep(100);
  for (let i = 0; i < 20 && mine(root).length > 0; i++) {
    signal(mine(root), "SIGKILL");
    await sleep(100);
  }
  rmSync(root, { recursive: true, force: true, maxRetries: 5 });
}

if (import.meta.main) {
  const [root] = process.argv.slice(2);
  if (!root) throw new Error("usage: reaper.ts <root>");
  process.stdin.resume();
  process.stdin.once("end", () => void cleanUp(root));
}
