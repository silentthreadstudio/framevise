/**
 * Ties the programs a test starts to that test, so a test that runs out of time ends them instead
 * of abandoning them. An abandoned ffmpeg outlives the test's scratch folder and fails a later,
 * unrelated test. Node aborts `t.signal` at a test's timeout; bun's `node:test` never does, so the
 * deadline keeps its own clock and falls before the runner's, while the test can still fail.
 *
 *   test("…", { timeout: 60_000 }, async (t) => {
 *     const { signal, exec } = deadline(t, 60_000);
 *     const file = await video(at("a.mp4"), { … }, signal);
 *     const report = await checkMotion({ … }, exec);
 *   });
 */
import { type Exit, runtimeSpawn } from "../../src/jobs/proc/index.ts";
import { type Exec, localExec } from "../../src/media/exec.ts";

/** How long before the test's own timeout its deadline falls: time to kill and fail in the test. */
export const MARGIN_MS = 1_000;

/**
 * A signal that aborts when the runner aborts `t.signal`, or `MARGIN_MS` before `timeout` (at half
 * a timeout shorter than twice that), and an `Exec` that ends with it.
 */
export function deadline(
  t: { signal: AbortSignal },
  timeout: number,
): { signal: AbortSignal; exec: Exec } {
  const ms = Math.max(timeout - MARGIN_MS, timeout / 2);
  const clock = new AbortController();
  const reason = new Error(`the test ran out of time: ${ms} of its ${timeout} ms`);
  setTimeout(() => clock.abort(reason), ms).unref();
  const signal = AbortSignal.any([t.signal, clock.signal]);
  return { signal, exec: abortable(signal) };
}

/**
 * `localExec` that ends with `signal`: aborting kills the running program's process group, and a
 * program asked for after the abort is not started. Either way its `Exit` names the reason.
 * Without a signal it is `localExec`.
 */
export function abortable(signal?: AbortSignal): Exec {
  if (!signal) return localExec;
  return async (argv, options) => {
    if (signal.aborted) return { code: null, signal: null, stderr: "", error: why(signal) };
    const proc = runtimeSpawn(argv, options);
    const stop = () => proc.kill("SIGKILL");
    signal.addEventListener("abort", stop, { once: true });
    try {
      const exit: Exit = await proc.exited;
      return exit.code !== 0 && signal.aborted ? { ...exit, error: why(signal) } : exit;
    } finally {
      signal.removeEventListener("abort", stop);
    }
  };
}

function why(signal: AbortSignal): string {
  const { reason } = signal;
  return `stopped, ${reason instanceof Error ? reason.message : String(reason)}`;
}
