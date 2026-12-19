/**
 * The process port: how the scheduler starts a job's process, on `Bun.spawn` or on
 * `node:child_process` (plan § 7 rule 9, AC11). Each process starts as the leader of its own
 * process group, so `kill` reaches everything it started (a headless Chrome too).
 */

export interface SpawnOptions {
  cwd?: string;
  env?: Record<string, string | undefined>;
  /** Called with each line the process writes to stdout. */
  onLine?: (line: string) => void;
}

/** How a process ended. `error` is set when it could not start at all. */
export interface Exit {
  code: number | null;
  signal: string | null;
  /** The last few kilobytes of stderr, for the reason a job failed. */
  stderr: string;
  error?: string;
}

export interface Proc {
  readonly pid: number;
  /** Settles once the process has exited and its pipes have closed; never rejects. */
  readonly exited: Promise<Exit>;
  /** Signals the whole process group; does nothing once the group is gone. */
  kill(signal: NodeJS.Signals): void;
}

export type Spawn = (argv: readonly string[], options?: SpawnOptions) => Proc;

/** How much of stderr an `Exit` keeps. */
export const STDERR_TAIL = 4096;

/** Signals the group led by `pid`; a group that is already gone is not an error. */
export function killGroup(pid: number, signal: NodeJS.Signals): void {
  if (pid <= 0) return;
  try {
    process.kill(-pid, signal);
  } catch (e) {
    if ((e as { code?: unknown }).code !== "ESRCH") throw e;
  }
}

/** Splits a text stream into lines for `onLine`, keeping a stderr tail. */
export function lineReader(onLine?: (line: string) => void) {
  let rest = "";
  return {
    push(text: string) {
      if (!onLine) return;
      rest += text;
      const lines = rest.split("\n");
      rest = lines.pop() ?? "";
      for (const line of lines) onLine(line);
    },
    end() {
      if (onLine && rest) onLine(rest);
      rest = "";
    },
  };
}

export function tail(text: string): string {
  return text.length > STDERR_TAIL ? text.slice(-STDERR_TAIL) : text;
}
