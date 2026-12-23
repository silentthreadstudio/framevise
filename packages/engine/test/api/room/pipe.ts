/**
 * A named pipe that tells on whoever waits on it. An open that waits for a writer blocks the whole
 * thread, so no timer of the test could end it: a worker writes to the pipe instead, which lets the
 * reader go and records that it was stuck.
 */
import { execFileSync } from "node:child_process";
import { Worker } from "node:worker_threads";
import { WAIT_MS } from "../../helpers/spawning.ts";

/** How long a reader is left waiting before the worker lets it go. */
const PATIENCE_MS = 1_500;

const WRITER = `
const { workerData: { path, ms, stuck } } = require("node:worker_threads");
const { closeSync, constants, openSync } = require("node:fs");
setInterval(() => {
  try {
    closeSync(openSync(path, constants.O_WRONLY | constants.O_NONBLOCK));
    Atomics.add(stuck, 0, 1);
  } catch {}
}, ms);
Atomics.store(stuck, 1, 1);
Atomics.notify(stuck, 1);
`;

export const makePipe = (path: string) => execFileSync("mkfifo", [path]);

/** Runs `fn` and fails if it ever waited on the pipe at `path`. */
export async function neverWaits<T>(path: string, fn: () => T | Promise<T>): Promise<T> {
  const stuck = new Int32Array(new SharedArrayBuffer(8));
  const worker = new Worker(WRITER, {
    eval: true,
    workerData: { path, ms: PATIENCE_MS, stuck },
  });
  // Waited for without the event loop, which the types of both runtimes share no listener for.
  Atomics.wait(stuck, 1, 0, WAIT_MS);
  let result: T | undefined;
  let failure: unknown;
  try {
    result = await fn();
  } catch (e) {
    failure = e;
  }
  await worker.terminate();
  if (Atomics.load(stuck, 0) > 0) throw new Error(`the read waited on the pipe at ${path}`);
  if (failure) throw failure;
  return result as T;
}
