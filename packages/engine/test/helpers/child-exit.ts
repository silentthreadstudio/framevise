/**
 * Ends a program a test started and waits for it. A signal is only sent by `kill`: the program can
 * still write until it has exited, so a cleanup that deletes what it writes must come after that.
 */
import type { ChildProcess } from "node:child_process";
import type { EventEmitter } from "node:events";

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
