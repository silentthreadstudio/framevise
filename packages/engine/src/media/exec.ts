/**
 * How media work starts its programs (ffmpeg, ffprobe, the audio worker): through an `Exec`, the
 * shape of a scheduler job's `ctx.exec`, so heavy work can run under the scheduler while light
 * probes run directly with `localExec`.
 */
import { AsyncLocalStorage } from "node:async_hooks";
import { type Exit, runtimeSpawn, type SpawnOptions } from "../jobs/proc/index.ts";

/** Runs one process to its end. */
export type Exec = (argv: readonly string[], options?: SpawnOptions) => Promise<Exit>;

const scope = new AsyncLocalStorage<AbortSignal>();

/**
 * Runs `fn` so that every program `localExec` starts inside it, however deep, ends with `signal`:
 * aborting kills a running one's process group, and one asked for after the abort is not started.
 * Either way its `Exit` names the abort's reason in `error`.
 */
export function withSignal<T>(signal: AbortSignal, fn: () => T): T {
  return scope.run(signal, fn);
}

/**
 * Runs `fn` outside any `withSignal` scope: for work shared beyond the caller, such as a cached
 * result later callers await, which one caller's abort must not end.
 */
export function withoutSignal<T>(fn: () => T): T {
  return scope.exit(fn);
}

/** The signal of the `withSignal` call this runs inside, if any. */
export function execSignal(): AbortSignal | undefined {
  return scope.getStore();
}

/** Runs a process directly, outside the scheduler: for probes and measurements. */
export const localExec: Exec = async (argv, options) => {
  const signal = scope.getStore();
  if (!signal) return runtimeSpawn(argv, options).exited;
  if (signal.aborted) return { code: null, signal: null, stderr: "", error: stopped(signal) };
  const proc = runtimeSpawn(argv, options);
  const kill = () => proc.kill("SIGKILL");
  signal.addEventListener("abort", kill, { once: true });
  try {
    const exit = await proc.exited;
    return exit.code !== 0 && signal.aborted ? { ...exit, error: stopped(signal) } : exit;
  } finally {
    signal.removeEventListener("abort", kill);
  }
};

function stopped(signal: AbortSignal): string {
  const { reason } = signal;
  return `stopped, ${reason instanceof Error ? reason.message : String(reason)}`;
}

/** Runs `argv` and returns its stdout lines and stderr tail; throws when it does not exit 0. */
export async function run(
  exec: Exec,
  argv: readonly string[],
): Promise<{ lines: string[]; stderr: string }> {
  const lines: string[] = [];
  const exit = await exec(argv, { onLine: (line) => lines.push(line) });
  if (exit.code !== 0) {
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
