/**
 * How long work holds its thread, told apart from how long the machine keeps it waiting. Under
 * load a process is left unscheduled for seconds, which a wall clock counts as its own. These count
 * the CPU time the work used, so the bounds on it hold on a busy machine. Neither sees a wait that
 * uses no CPU: a test for one needs a sign of its own, as `room/pipe.ts` gives.
 */
import { execFileSync } from "node:child_process";

/** CPU time this thread has used, in ms. */
function threadMs(): number {
  const { user, system } = process.threadCpuUsage();
  return (user + system) / 1000;
}

/** Starts counting; the function returned gives the CPU ms this thread has used since. */
export function cpuTimer(): () => number {
  const began = threadMs();
  return () => threadMs() - began;
}

/** CPU ms the program `pid` has used on all its threads, to the 10 ms `ps` counts in. */
export function cpuOf(pid: number): number {
  const shown = execFileSync("ps", ["-o", "time=", "-p", String(pid)], { encoding: "utf8" });
  const parts = shown.trim().split(/[-:]/).map(Number);
  return parts.reduce((total, part) => total * 60 + part, 0) * 1000;
}

/**
 * Watches the event loop from a timer. `longest()` is the longest it was held since the watch
 * began: of each stretch between two ticks, the CPU this thread used in it, or its length if less.
 */
export function watchLoop(): { longest(): number; stop(): void } {
  let held = 0;
  let wall = performance.now();
  let cpu = threadMs();
  const tick = () => {
    const now = performance.now();
    const used = threadMs();
    held = Math.max(held, Math.min(now - wall, used - cpu));
    wall = now;
    cpu = used;
  };
  const timer = setInterval(tick, 5);
  return {
    longest() {
      tick();
      return held;
    },
    stop: () => clearInterval(timer),
  };
}
