/**
 * How media work starts its programs (ffmpeg, ffprobe, the audio worker): through an `Exec`, the
 * shape of a scheduler job's `ctx.exec`, so heavy work can run under the scheduler while light
 * probes run directly with `localExec`.
 */

import { AsyncLocalStorage } from "node:async_hooks";
import { execFileSync, spawn } from "node:child_process";
import { type Exit, runtimeSpawn, type SpawnOptions } from "../jobs/proc/index.ts";
import { childEnv, type Proc } from "../jobs/proc/port.ts";

/** Runs one process to its end. */
export type Exec = (argv: readonly string[], options?: SpawnOptions) => Promise<Exit>;

/** What a `withSignal` scope holds: its signal, and the one for work shared beyond its caller. */
interface Scope {
  signal: AbortSignal | undefined;
  shared: AbortSignal | undefined;
}

const scope = new AsyncLocalStorage<Scope>();

/**
 * Runs `fn` so that every program `localExec` starts inside it, however deep, ends with `signal`:
 * aborting kills a running one, and one asked for after the abort is not started. Either way its
 * `Exit` names the abort's reason in `error`. A scoped program that exits takes what it left
 * running in its process group with it, and one still running dies with a runner that is killed.
 * `shared` is the signal of work started `withoutSignal` inside `fn`; without one that work is
 * not tied to any signal.
 */
export function withSignal<T>(signal: AbortSignal, fn: () => T, shared?: AbortSignal): T {
  return scope.run({ signal, shared }, fn);
}

/**
 * Runs `fn` outside the `withSignal` signal: for work shared beyond the caller, such as a cached
 * result later callers await, which one caller's abort must not end. It still ends with the
 * scope's `shared` signal, when it has one (a test file's, which outlives each test).
 */
export function withoutSignal<T>(fn: () => T): T {
  const shared = scope.getStore()?.shared;
  return shared ? scope.run({ signal: shared, shared }, fn) : scope.exit(fn);
}

/** The signal of the `withSignal` call this runs inside, if any. */
export function execSignal(): AbortSignal | undefined {
  return scope.getStore()?.signal;
}

/** Runs a process directly, outside the scheduler: for probes and measurements. */
export const localExec: Exec = async (argv, options) => {
  const signal = scope.getStore()?.signal;
  if (!signal) return runtimeSpawn(argv, options).exited;
  if (signal.aborted) return { code: null, signal: null, stderr: "", error: stopped(signal) };
  const proc = runtimeSpawn(argv, options);
  const unwatch = watch(proc.pid);
  // Whether the abort found the program running: its exit code does not say it was not cut short.
  let cut = false;
  const kill = () => {
    cut = killTree(proc);
  };
  signal.addEventListener("abort", kill, { once: true });
  try {
    const exit = await proc.exited;
    return cut ? { ...exit, error: stopped(signal) } : exit;
  } finally {
    signal.removeEventListener("abort", kill);
    unwatch();
  }
};

/**
 * Kills the group led by `pid` if this process dies: a scoped program leads its own group, so that
 * what it leaves behind is reaped when it exits, and a runner killed with its group (a limit,
 * Ctrl-C, a CI cancel) no longer takes it along. A shell in a group of its own waits for its stdin
 * to close, which the runner's death does however it dies. Returns what calls the watch off.
 */
function watch(pid: number): () => void {
  if (!pid) return () => {};
  const dog = spawn("sh", ["-c", 'read _ || kill -KILL -- "-$0"', String(pid)], {
    env: childEnv(),
    stdio: ["pipe", "ignore", "ignore"],
    detached: true,
  });
  // A shell that cannot start leaves the program unwatched; its own run is not at fault.
  (dog as unknown as { on(event: "error", listener: () => void): void }).on("error", () => {});
  return () => {
    dog.kill("SIGKILL");
  };
}

/**
 * Kills a program and everything it started (`uv run` starts a python): by pid, each parent before
 * its children, so none sees a child die and carries on as if it had ended (a group signal alone
 * reaches the members in no such order), then its group. The pids are found through their parents,
 * so the table is read before any kill. One read is enough: what is forked after it is in the group
 * unless it also leaves it at once, and once its parents are dead another read could not tie that
 * one to the program either. Answers `false` for a program that had already exited, or never
 * started.
 */
function killTree(proc: Proc): boolean {
  // One that could not start has pid 0, and everything on the machine is below pid 0.
  if (!proc.pid) return false;
  const { exited, below } = tree(proc.pid);
  for (const p of [proc.pid, ...below]) {
    try {
      process.kill(p, "SIGKILL");
    } catch {}
  }
  proc.kill("SIGKILL");
  return !exited;
}

/**
 * The pids below `pid` in the process tree, each after its parent, and whether `pid` has exited but
 * not been reaped here yet (a zombie, or gone from the table). When `ps` cannot say: none, running.
 */
function tree(pid: number): { exited: boolean; below: number[] } {
  let table: string;
  try {
    table = execFileSync("ps", ["-A", "-o", "pid=,ppid=,stat="], {
      encoding: "utf8",
      env: childEnv(),
    });
  } catch {
    return { exited: false, below: [] };
  }
  let exited = true;
  const children = new Map<number, number[]>();
  for (const line of table.split("\n")) {
    const [id, ppid, stat = ""] = line.trim().split(/\s+/);
    const child = Number(id);
    const parent = Number(ppid);
    if (!child || Number.isNaN(parent)) continue;
    if (child === pid) exited = stat.startsWith("Z");
    children.set(parent, [...(children.get(parent) ?? []), child]);
  }
  const below: number[] = [];
  for (let at: number | undefined = pid, i = 0; at !== undefined; at = below[i++]) {
    below.push(...(children.get(at) ?? []));
  }
  return { exited, below };
}

function stopped(signal: AbortSignal): string {
  const { reason } = signal;
  return `stopped, ${reason instanceof Error ? reason.message : String(reason)}`;
}

/**
 * Runs `argv` and returns its stdout lines and stderr tail; throws when it does not exit 0, or was
 * stopped.
 */
export async function run(
  exec: Exec,
  argv: readonly string[],
): Promise<{ lines: string[]; stderr: string }> {
  const lines: string[] = [];
  const exit = await exec(argv, { onLine: (line) => lines.push(line) });
  if (exit.code !== 0 || exit.error) {
    const how = exit.error ?? (exit.signal ? `signal ${exit.signal}` : `exit ${exit.code}`);
    throw new Error(`${argv[0]} failed (${how}): ${exit.stderr.trim() || "no output"}`);
  }
  return { lines, stderr: exit.stderr };
}

/**
 * A path written into an ffmpeg filter option. Filter graphs give `:`, `,`, `;`, `'`, `\` and
 * brackets meanings of their own, so only plain paths (temporary folders) are accepted.
 */
export function filterPath(path: string): string {
  if (!/^[\w/.-]+$/.test(path)) throw new Error(`not a plain path for an ffmpeg filter: ${path}`);
  return path;
}
