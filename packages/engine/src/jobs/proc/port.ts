/**
 * The process port: how the scheduler starts a job's process, on `Bun.spawn` or on
 * `node:child_process` (plan § 7 rule 9, AC11). Each process starts as the leader of its own
 * process group, so `kill` reaches everything it started (a headless Chrome too). No process gets
 * a secret: each adapter passes `childEnv` as its environment.
 */
import { SECRET_NAMES } from "../secrets.ts";

export interface SpawnOptions {
  cwd?: string;
  env?: Record<string, string | undefined>;
  /** Called with each line the process writes to stdout. */
  onLine?: (line: string) => void;
  /** The same for stderr, whose tail the `Exit` keeps whether or not this is set. */
  onErrorLine?: (line: string) => void;
  /** Called whenever the process writes to stdout, whole lines or not; nothing is kept for it. */
  onOutput?: () => void;
  /**
   * How long the program may show no progress before it is taken to hang (`attended`). Set, it is
   * watched whatever its name; unset, only `ffmpeg` and `ffprobe` are.
   */
  quietMs?: number;
  /** Called before a hung program is started again: what `onLine` heard from it does not count. */
  onRetry?: () => void;
}

/**
 * How a process ended. `error` is set when it could not start at all, and when it was stopped
 * before it finished (`localExec` under `withSignal`). A stopped one can still carry `code` 0, so
 * success is `code` 0 with no `error`. A cancelled job's stop under `ctx.exec` sets no `error`: a
 * runner that acts on an exit checks `ctx.signal` too.
 */
export interface Exit {
  code: number | null;
  signal: string | null;
  /** The last few kilobytes of stderr, for the reason a job failed. */
  stderr: string;
  error?: string;
  /** It stopped answering twice and was stopped: `error` is the sentence for a person. */
  hung?: true;
}

export interface Proc {
  readonly pid: number;
  /**
   * Settles once the process itself has exited; never rejects. Its group is killed at that moment,
   * so nothing it left in its group (holding its pipes or not) outlives it, and the pipes are
   * drained for at most `DRAIN_MS` more. A child that starts its own process group (or session)
   * escapes this reap and can outlive the job; holding the pipes, it delays `exited` by at most
   * `DRAIN_MS`, so it never holds a slot.
   */
  readonly exited: Promise<Exit>;
  /**
   * Signals the whole process group; does nothing once the group is gone. Answers `false`, never
   * throws, when the OS refuses the signal (EPERM): a group that may still be alive. A port that
   * cannot tell may answer nothing.
   */
  kill(signal: NodeJS.Signals): boolean | undefined;
}

export type Spawn = (argv: readonly string[], options?: SpawnOptions) => Proc;

/**
 * A job process's environment: `env`, or the engine's own, without the secrets. Always passed
 * explicitly, since `Bun.spawn` with none hands on the environment the engine started with.
 */
export function childEnv(
  env: Record<string, string | undefined> = process.env,
): Record<string, string | undefined> {
  const child = { ...env };
  for (const name of SECRET_NAMES) delete child[name];
  return child;
}

/** How long an exited process's pipes may take to close once its group is killed. */
export const DRAIN_MS = 500;

/** Waits for `pipes` to close, for at most `DRAIN_MS`. */
export function drain(pipes: Promise<unknown>): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const cap = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, DRAIN_MS);
  });
  return Promise.race([pipes.then(() => {}), cap]).finally(() => clearTimeout(timer));
}

/** Kills what is left of an exited leader's group; a member it may not signal is left alone. */
export function reapGroup(pid: number): void {
  killGroup(pid, "SIGKILL");
}

/** How much of stderr an `Exit` keeps. */
export const STDERR_TAIL = 4096;

/**
 * Signals the group led by `pid`; a group that is already gone is not an error (ESRCH). Answers
 * `false` when the OS refuses the signal (EPERM): macOS does for a group that holds only zombies,
 * and a member that changed identity is out of reach while it lives.
 */
export function killGroup(pid: number, signal: NodeJS.Signals): boolean {
  if (pid <= 0) return true;
  try {
    process.kill(-pid, signal);
  } catch (e) {
    const { code } = e as { code?: unknown };
    if (code === "EPERM") return false;
    if (code !== "ESRCH") throw e;
  }
  return true;
}

/** Splits a text stream into lines for `onLine`, keeping a stderr tail. */
export function lineReader(onLine?: (line: string) => void, onOutput?: () => void) {
  let rest = "";
  return {
    push(text: string) {
      onOutput?.();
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
