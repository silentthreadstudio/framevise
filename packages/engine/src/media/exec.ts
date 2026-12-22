/**
 * How media work starts its programs (ffmpeg, ffprobe, the audio worker): through an `Exec`, the
 * shape of a scheduler job's `ctx.exec`, so heavy work can run under the scheduler while light
 * probes run directly with `localExec`.
 */

import { AsyncLocalStorage } from "node:async_hooks";
import { execFileSync, spawn } from "node:child_process";
import { accessSync, constants, statSync } from "node:fs";
import { delimiter, resolve } from "node:path";
import { type Exit, runtimeSpawn, type SpawnOptions } from "../jobs/proc/index.ts";
import {
  childEnv,
  drain,
  killGroup,
  lineReader,
  type Proc,
  reapGroup,
  tail,
} from "../jobs/proc/port.ts";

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
 * running in its process group with it, and one still running dies when its runner does, however
 * it ends. A runner that traps a signal and carries on no longer has that signal reach them.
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
  const proc = watched(argv, options);
  // Whether the abort found the program running: its exit code does not say it was not cut short.
  let cut = false;
  const kill = () => {
    cut = proc.kill("SIGKILL") === true;
  };
  signal.addEventListener("abort", kill, { once: true });
  try {
    const exit = await proc.exited;
    return cut ? { ...exit, error: stopped(signal) } : exit;
  } finally {
    signal.removeEventListener("abort", kill);
  }
};

/**
 * The shell a scoped program starts as: it starts the watch, then becomes the program, which keeps
 * its pid, exit and streams. So the program cannot run before it is watched. The watch waits on
 * fd 3, a pipe only the runner holds the other end of and never writes to: it closes when the
 * runner ends, however it ends, and the watch then kills the program's group. It is forked twice,
 * so it is no child of the program's to wait for.
 */
export const WATCHED = '( { read _ <&3 || kill -KILL "-$$"; } >/dev/null 2>&1 & ); exec "$@" 3<&-';

/** The events read here; with two @types/node versions installed, ChildProcess loses them. */
interface ChildEvents {
  once(event: "error", listener: (error: Error) => void): void;
  once(event: "exit", listener: (code: number | null, signal: string | null) => void): void;
  once(event: "close", listener: () => void): void;
}

/**
 * `runtimeSpawn` for a scoped program: it leads its own group as there, watched (see `WATCHED`) so
 * that it does not outlive its runner, and `kill` ends its whole tree. It answers `false`, sending
 * nothing, once the exit was seen. Each one running holds one file descriptor more, so a runner
 * close to its limit of them can start fewer.
 * A scoped script with no `#!` line runs; one with a missing interpreter exits 1 (dash: 127).
 */
function watched(
  argv: readonly string[],
  options: SpawnOptions = {},
): Pick<Proc, "exited" | "kill"> {
  const [command = "", ...args] = argv;
  // What cannot run is spawned as it is, so that its error names it and not the shell.
  const [file, fileArgs] = runnable(command, options)
    ? ["/bin/sh", ["-c", WATCHED, "sh", command, ...args]]
    : [command, args];
  let child: ReturnType<typeof spawn>;
  try {
    child = spawn(file, fileArgs, {
      ...(options.cwd ? { cwd: options.cwd } : {}),
      env: childEnv(options.env),
      stdio: ["ignore", "pipe", "pipe", "pipe"],
      detached: true,
    });
  } catch (e) {
    const error = e instanceof Error ? e.message : String(e);
    return {
      exited: Promise.resolve({ code: null, signal: null, stderr: "", error }),
      kill: () => false,
    };
  }
  const lines = lineReader(options.onLine);
  let err = "";
  child.stdout?.setEncoding("utf8");
  child.stderr?.setEncoding("utf8");
  child.stdout?.on("data", (text: string) => lines.push(text));
  child.stderr?.on("data", (text: string) => {
    err = tail(err + text);
  });
  const exited = new Promise<Exit>((done) => {
    const events = child as unknown as ChildEvents;
    events.once("error", (error) => {
      if (!child.pid) done({ code: null, signal: null, stderr: err, error: error.message });
    });
    let closed = () => {};
    const pipes = new Promise<void>((all) => {
      closed = all;
    });
    events.once("close", () => closed());
    events.once("exit", (code, signal) => {
      // What it left in its group goes, the watch too; then the watch's pipe can be let go.
      reapGroup(child.pid ?? 0);
      child.stdio[3]?.destroy();
      void drain(pipes).then(() => {
        lines.end();
        done({ code, signal, stderr: err });
      });
    });
  });
  return {
    exited,
    kill: () => {
      const { pid } = child;
      // One that could not start has no pid, and everything on the machine is below pid 0.
      if (!pid || child.exitCode !== null || child.signalCode !== null) return false;
      return killTree(pid);
    },
  };
}

/** Whether `command` can be run, looked up as a spawn does: from `cwd`, through `env`'s PATH. */
function runnable(command: string, { cwd = ".", env }: SpawnOptions): boolean {
  const path = childEnv(env).PATH ?? "/usr/bin:/bin";
  const places = command.includes("/") ? [""] : path.split(delimiter);
  return places.some((dir) => {
    try {
      const file = resolve(cwd, dir, command);
      accessSync(file, constants.X_OK);
      return statSync(file).isFile() && statSync(cwd).isDirectory();
    } catch {
      return false;
    }
  });
}

/**
 * Kills a program and everything it started (`uv run` starts a python): by pid, each parent before
 * its children, so none sees a child die and carries on as if it had ended (a group signal alone
 * reaches the members in no such order), then its group. The pids are found through their parents,
 * so the table is read before any kill, and once: with the parents dead another read could not tie
 * a new process to the program. One forked after the read still dies with the group, unless it is
 * in another: it left at once, or its parent had already left and it inherited that group. Such a
 * one survives. Answers `false` for a program that had already exited.
 */
function killTree(pid: number): boolean {
  const { exited, below } = tree(pid);
  for (const p of [pid, ...below]) {
    try {
      process.kill(p, "SIGKILL");
    } catch {}
  }
  killGroup(pid, "SIGKILL");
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
