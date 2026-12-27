/**
 * The programs of jobs, written down while they run, so that an engine that was killed leaves none
 * for ever: each leads a process group of its own and outlives it, a browser that draws a clip too.
 * The next engine on the same home ends them.
 */
import { execFileSync } from "node:child_process";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { killGroup, type Spawn } from "./port.ts";

/** `spawn`, with the programs that run now in `file`, by process id and command line. */
export function writtenDown(spawn: Spawn, file: string): Spawn {
  const running = new Map<number, string>();
  const write = () => {
    try {
      writeFileSync(file, JSON.stringify([...running]), { mode: 0o600 });
    } catch {
      // The job goes on; only the program of a killed engine would then stay.
    }
  };
  return (argv, options) => {
    const proc = spawn(argv, options);
    if (proc.pid <= 0) return proc;
    running.set(proc.pid, argv.join(" "));
    write();
    void proc.exited.then(() => {
      running.delete(proc.pid);
      write();
    });
    return proc;
  };
}

/**
 * Ends what an earlier engine left running, and says how many. A process id is used again by the
 * system, so only one that still runs under the very command line written down is ours.
 */
export function endLeft(file: string): number {
  let left: unknown;
  try {
    left = JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return 0;
  }
  rmSync(file, { force: true });
  let ended = 0;
  for (const row of Array.isArray(left) ? left : []) {
    const [pid, command] = Array.isArray(row) ? row : [];
    if (!Number.isInteger(pid) || pid <= 1 || commandOf(pid) !== command) continue;
    killGroup(pid, "SIGKILL");
    ended++;
  }
  return ended;
}

function commandOf(pid: number): string | undefined {
  try {
    const args = ["-ww", "-o", "command=", "-p", String(pid)];
    const stdio: ["ignore", "pipe", "ignore"] = ["ignore", "pipe", "ignore"];
    return execFileSync("/bin/ps", args, { encoding: "utf8", stdio }).replace(/\n$/, "");
  } catch {
    return undefined;
  }
}
