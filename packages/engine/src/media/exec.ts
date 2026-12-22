/**
 * How media work starts its programs (ffmpeg, ffprobe, the audio worker): through an `Exec`, the
 * shape of a scheduler job's `ctx.exec`, so heavy work can run under the scheduler while light
 * probes run directly with `localExec`.
 */

import { AsyncLocalStorage } from "node:async_hooks";
import { execFileSync, spawn as nodeSpawn } from "node:child_process";
import { type Exit, runtimeSpawn, type SpawnOptions } from "../jobs/proc/index.ts";
import { childEnv, drain, lineReader, type Proc, tail } from "../jobs/proc/port.ts";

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
 * `Exit` names the abort's reason in `error`. Inside a scope the programs stay in the caller's
 * own process group instead of leading one, so they also die with a runner that is killed.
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
  const proc = attached(argv, options);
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

/** The events read here; with two @types/node versions installed, ChildProcess loses them. */
interface ChildEvents {
  once(event: "error", listener: (error: Error) => void): void;
  once(event: "exit", listener: (code: number | null, signal: string | null) => void): void;
  once(event: "close", listener: () => void): void;
}

/**
 * `runtimeSpawn` without its own process group: the program stays in the caller's, so a runner
 * killed with its group (a limit, Ctrl-C, a CI cancel) takes it along. With no group of its own to
 * signal, `kill` ends the program and everything it started (`uv run` starts a python), by pid:
 * each parent before its children, so none sees a child die and carries on as if it had ended. It
 * answers `false` for a program that had already exited.
 */
function attached(
  argv: readonly string[],
  options: SpawnOptions = {},
): Pick<Proc, "exited" | "kill"> {
  const [command = "", ...args] = argv;
  let child: ReturnType<typeof nodeSpawn>;
  try {
    child = nodeSpawn(command, args, {
      ...(options.cwd ? { cwd: options.cwd } : {}),
      env: childEnv(options.env),
      stdio: ["ignore", "pipe", "pipe"],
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
  const exited = new Promise<Exit>((resolve) => {
    const events = child as unknown as ChildEvents;
    events.once("error", (error) => {
      if (!child.pid) resolve({ code: null, signal: null, stderr: err, error: error.message });
    });
    let closed = () => {};
    const pipes = new Promise<void>((done) => {
      closed = done;
    });
    events.once("close", () => closed());
    events.once("exit", (code, signal) => {
      void drain(pipes).then(() => {
        lines.end();
        resolve({ code, signal, stderr: err });
      });
    });
  });
  return {
    exited,
    kill: (signal) => {
      const { pid } = child;
      if (!pid || child.exitCode !== null || child.signalCode !== null) return false;
      const { exited, below } = tree(pid);
      for (const p of [pid, ...below]) {
        try {
          process.kill(p, signal);
        } catch {}
      }
      return !exited;
    },
  };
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
