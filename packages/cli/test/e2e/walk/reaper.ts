/**
 * Cleans up after the walk, however it ends. The walk starts this file as a process of its own
 * group and holds its stdin open: when stdin closes, because the walk finished, failed or was
 * killed, everything under the walk's folder is stopped and the folder removed. It signals only
 * processes whose command line names that folder, and the engine in its own engine home.
 */
import { execFileSync } from "node:child_process";
import { existsSync, rmSync } from "node:fs";
import { join } from "node:path";
import { enginePaths } from "@framevise/engine/client";
import { stopEngine } from "../../core/helpers.ts";

/** The processes whose command line names `root`, this one left out. */
export function under(root: string): { pid: number; command: string }[] {
  const out = execFileSync("ps", ["-axww", "-o", "pid=,command="], {
    encoding: "utf8",
    maxBuffer: 1 << 26,
  });
  return out.split("\n").flatMap((line) => {
    const [, pid, command] = /^\s*(\d+) (.*)$/.exec(line) ?? [];
    if (!command?.includes(root) || command.includes("reaper.ts")) return [];
    return Number(pid) === process.pid ? [] : [{ pid: Number(pid), command }];
  });
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function kill(root: string): void {
  for (const { pid } of under(root)) {
    try {
      process.kill(pid, "SIGKILL");
    } catch {}
  }
}

export async function cleanUp(root: string): Promise<void> {
  const home = join(root, "fv");
  // The commands first, so that none starts another engine behind our back.
  kill(root);
  // An engine that is still starting has no lock to be stopped by yet.
  const { lock, starting } = enginePaths(home);
  for (let i = 0; i < 50 && existsSync(starting) && !existsSync(lock); i++) await sleep(100);
  await stopEngine(home);
  for (let i = 0; i < 20 && under(root).length > 0; i++) {
    kill(root);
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
