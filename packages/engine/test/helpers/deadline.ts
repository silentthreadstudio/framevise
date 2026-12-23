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
import { fileURLToPath } from "node:url";
import { type Exec, localExec, withSignal } from "../../src/media/exec.ts";

/** How long before the test's own timeout its deadline falls: time to kill and fail in the test. */
export const MARGIN_MS = 5_000;

const END = new Error("the test file ended");

/** One test file's shared work: its signal, and how many of its tests have yet to finish. */
const files = new Map<string, { ended: AbortController; pending: number; started: boolean }>();

function fileOf(path: string) {
  const known = files.get(path);
  if (known) return known;
  const fresh = { ended: new AbortController(), pending: 0, started: false };
  files.set(path, fresh);
  return fresh;
}

// The runner's own end of a file: node runs each file in a process of its own, bun runs them one
// after the other in one, where this hook is the first importer's and ends only that file's work.
after(() => {
  for (const f of files.values()) if (f.started) f.ended.abort(END);
});
process.once("exit", () => {
  for (const f of files.values()) f.ended.abort(END);
});

const SELF = fileURLToPath(import.meta.url);

/** The file that called into this one: the first frame of the stack outside it. */
function callerFile(): string {
  for (const line of (new Error().stack ?? "").split("\n").slice(1)) {
    const path = /(?:file:\/\/)?(\/.+?):\d+:\d+\)?$/.exec(line)?.[1];
    if (path && path !== SELF) return path;
  }
  return "";
}

/** A media test's timeout when it names none: ffmpeg work slows with the machine's load. */
export const MEDIA_TIMEOUT = 120_000;

/** The longest delay `setTimeout` keeps: a longer one (Infinity too) fires after 1 ms instead. */
const MAX_DELAY = 2 ** 31 - 1;

/**
 * A signal that aborts when the runner aborts `t.signal`, or `MARGIN_MS` before `timeout` (at half
 * a timeout shorter than twice that), and an `Exec` that ends with it. A `timeout` that is not
 * finite or is above `MAX_DELAY` has no clock of its own: only the runner ends such a test.
 */
export function deadline(
  t: { signal: AbortSignal },
  timeout: number,
): { signal: AbortSignal; exec: Exec } {
  if (!Number.isFinite(timeout) || timeout > MAX_DELAY) {
    return { signal: t.signal, exec: abortable(t.signal) };
  }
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
 * except work it starts `withoutSignal`, which ends with the test file.
 */
export function test(name: string, fn: TestFn): void;
export function test(name: string, options: TestOptions, fn: TestFn): void;
export function test(name: string, ...args: [TestFn] | [TestOptions, TestFn]): void {
  const [options, fn] = args.length === 1 ? [{}, args[0]] : args;
  const timeout = options.timeout ?? MEDIA_TIMEOUT;
  const path = callerFile();
  // A file's shared work ends with its last test: bun runs a hook of its own only for the first
  // file that imports this. A test is finished when it settles or its deadline falls.
  if (!options.skip) {
    const f = fileOf(path);
    // Node runs what is registered while a file still awaits at its top level, so the count can
    // reach 0 with tests to come: they share work under a signal of their own.
    if (f.ended.signal.aborted) f.ended = new AbortController();
    f.pending++;
  }
  nodeTest(name, { ...options, timeout }, async (t) => {
    const f = fileOf(path);
    f.started = true;
    const { signal } = deadline(t, timeout);
    let finished = !!options.skip;
    const finish = () => {
      if (finished) return;
      finished = true;
      if (--f.pending === 0) f.ended.abort(END);
    };
    signal.addEventListener("abort", finish, { once: true });
    try {
      return await withSignal(signal, () => fn(t, signal), f.ended.signal);
    } finally {
      finish();
    }
  });
}
