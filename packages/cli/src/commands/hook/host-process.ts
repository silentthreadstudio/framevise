/** The process of the host that runs this hook, and whether it still lives. */
import { execFileSync } from "node:child_process";
import { basename } from "node:path";

/** What a host starts a hook through. */
const SHELL = /^-?(?:sh|bash|zsh|dash|ksh|fish)$/;

const ps = (field: string, pid: number) =>
  execFileSync("ps", ["-o", `${field}=`, "-p", String(pid)], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
  }).trim();

/**
 * Whether Claude Code was started with `arguments_` for one answer (`claude -p "…"`): it ends with its
 * turn, and would wait for a hook in the background. With its input as a stream it goes on.
 */
export const answersOnce = (arguments_: string): boolean =>
  /\s(?:-p|--print)(?:\s|$)/.test(arguments_) &&
  !/\s--input-format[=\s]stream-json(?:\s|$)/.test(arguments_);

/** `answersOnce`, of the process `pid`. */
export function endsWithItsTurn(pid: number): boolean {
  try {
    return answersOnce(ps("args", pid));
  } catch {
    return false;
  }
}

/** The nearest process above this one that is no shell; undefined where it cannot be told. */
export function hostProcess(): number | undefined {
  let pid = process.ppid;
  for (let up = 0; up < 5 && pid > 1; up++) {
    try {
      const [, parent = "", name = ""] = /^(\d+)\s+(.*)$/.exec(ps("ppid=,comm", pid)) ?? [];
      if (name === "") return undefined;
      if (!SHELL.test(basename(name))) return pid;
      pid = Number(parent);
    } catch {
      return undefined;
    }
  }
  return undefined;
}

export function lives(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "EPERM";
  }
}
