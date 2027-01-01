/**
 * Ends a program a test started and waits for it. A signal is only sent by `kill`: the program can
 * still write until it has exited, so a cleanup that deletes what it writes must come after that.
 */
import { type ChildProcess, spawn } from "node:child_process";
import type { EventEmitter } from "node:events";
import { gone as goneWithin } from "../jobs/helpers.ts";
import { within } from "./limits.ts";

/** SIGKILLs `child` and returns once it has exited; at once if it already had or never started. */
export async function killAndWait(child: ChildProcess): Promise<void> {
  // A child that never started has no pid, and Node's kill in the same tick as the failed spawn
  // signals the caller's own process group.
  if (child.pid === undefined) return;
  // An exited child emits no second "exit": waiting for one would never end.
  if (child.exitCode !== null || child.signalCode !== null) return;
  const exited = new Promise((done) => {
    (child as unknown as EventEmitter).once("exit", done);
  });
  child.kill("SIGKILL");
  await exited;
}

/** How long a program has to end after SIGTERM, and then to be gone after SIGKILL. */
const GRACE_MS = 10_000;
const KILLED_MS = 30_000;

/** Waits until `pid` is gone, up to `ms` and no longer than the test has; whether it went. */
export const gone = (pid: number, ms: number) => goneWithin(pid, within(ms));

/** A pid that is neither this process nor one that `kill` reads as a group. */
const other = (pid: number) => pid > 1 && pid !== process.pid;

/** SIGKILLs the program `pid`, one that is no `ChildProcess` here, and returns once it is gone. */
export async function killPid(pid: number): Promise<void> {
  if (!other(pid)) return;
  try {
    process.kill(pid, "SIGKILL");
  } catch {}
  // Not cut to the test's time: a test that is out of it still waits for what it kills.
  if (!(await goneWithin(pid, KILLED_MS))) throw new Error(`${pid} outlived SIGKILL`);
}

/** Stops the program `pid` with SIGTERM, then SIGKILL, and returns once it is gone. */
export async function stopPid(pid: number, graceMs = GRACE_MS): Promise<void> {
  if (!other(pid)) return;
  try {
    process.kill(pid, "SIGTERM");
  } catch {}
  if (!(await gone(pid, graceMs))) await killPid(pid);
}

/**
 * Starts a program that runs `body` over and over, and returns once it has run it once. It ends by
 * itself after `limitMs`: a test that times out may never reach the `finally` that kills it.
 */
export async function looping(
  setup: string,
  body: string,
  args: string[],
  limitMs: number,
): Promise<ChildProcess> {
  const script = `${setup}
    const end = Date.now() + ${limitMs};
    for (let said = false; Date.now() < end; ) {
      ${body}
      if (!said) require("fs").writeSync(1, "\\n");
      said = true;
    }`;
  const child = spawn(process.execPath, ["-e", script, ...args], {
    stdio: ["ignore", "pipe", "ignore"],
  });
  await new Promise<void>((resolve, reject) => {
    child.stdout?.once("data", () => resolve());
    (child as unknown as EventEmitter).once("exit", () =>
      reject(new Error("the looping program ended before its first round")),
    );
  });
  return child;
}
