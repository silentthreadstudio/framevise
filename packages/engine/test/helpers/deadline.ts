/**
 * Ties the programs a test starts to that test, so a test that runs out of time ends them instead
 * of abandoning them. An abandoned ffmpeg outlives the test's scratch folder and fails a later,
 * unrelated test. Node aborts `t.signal` at a test's timeout; bun's `node:test` never does, so the
 * deadline keeps its own clock and falls before the runner's, while the test can still fail.
 *
 * A media suite imports `test` from here instead of from `node:test`: everything a test starts
 * through `localExec` (the media fixtures, the measures and checks) ends with its deadline, at any
 * depth, and its error stays in that test. Work a test shares with later ones (a cached build,
 * started `withoutSignal`) ends with the file instead: it outlives one test, not its file.
 *
 *   import { test } from "../helpers/deadline.ts";
 *   test("…", { timeout: 120_000 }, async () => {
 *     const r = await checkMotion({ film, file: await pan(at("p.mp4"), { … }) });
 *   });
 */
import { after, test as nodeTest, type TestContext, type TestOptions } from "node:test";
import { type Exec, localExec, withSignal } from "../../src/media/exec.ts";

/** How long before the test's own timeout its deadline falls: time to kill and fail in the test. */
export const MARGIN_MS = 1_000;

const file = new AbortController();
// Registered when the first suite imports this, so it runs before that suite's own hooks.
after(() => file.abort(new Error("the test file ended")));

/** Aborted once the file's tests have run: what work shared between its tests ends with. */
export const fileSignal: AbortSignal = file.signal;

/** A media test's timeout when it names none: ffmpeg work slows with the machine's load. */
export const MEDIA_TIMEOUT = 60_000;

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

/** `localExec` that ends with `signal` (see `withSignal`); without one it is `localExec`. */
export function abortable(signal?: AbortSignal): Exec {
  if (!signal) return localExec;
  return (argv, options) => withSignal(signal, () => localExec(argv, options));
}

type TestFn = (t: TestContext, signal: AbortSignal) => void | Promise<void>;

/**
 * `node:test`'s `test` for a suite that runs programs: the timeout (`MEDIA_TIMEOUT` unless named)
 * also sets the test's deadline, and every program it starts through `localExec` ends with it,
 * except work it starts `withoutSignal`, which ends with the file (`fileSignal`).
 */
export function test(name: string, fn: TestFn): void;
export function test(name: string, options: TestOptions, fn: TestFn): void;
export function test(name: string, ...args: [TestFn] | [TestOptions, TestFn]): void {
  const [options, fn] = args.length === 1 ? [{}, args[0]] : args;
  const timeout = options.timeout ?? MEDIA_TIMEOUT;
  nodeTest(name, { ...options, timeout }, (t) => {
    const { signal } = deadline(t, timeout);
    return withSignal(signal, () => fn(t, signal), fileSignal);
  });
}
