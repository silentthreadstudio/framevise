/**
 * Runs a scenario in Electron, passing its step lines on as they come, and ends it when they stop
 * or at its limit. `stopped` then says where it was.
 */
import { spawn } from "node:child_process";
import type { EventEmitter } from "node:events";

export interface Limits {
  /** A scenario that says no new step for this long hangs: no wait of its own is over 25 s. */
  stallMs?: number;
  /** The whole run's limit. */
  limitMs: number;
  /** How often the clock is read, and the gap that shows this process did not run. */
  tickMs?: number;
  gapMs?: number;
}

export function runScenario(
  electron: string,
  runner: string,
  env: NodeJS.ProcessEnv,
  name: string,
  { stallMs = 90_000, limitMs, tickMs = 5_000, gapMs = 30_000 }: Limits,
): Promise<{ output: string; stopped?: string }> {
  return new Promise((resolve, reject) => {
    // The films play as they do for a user, and nothing is heard of it where the tests run.
    const child = spawn(electron, ["--mute-audio", runner], {
      env,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let output = "";
    let last = "the start of Electron";
    let why: string | undefined;
    // A sleeping or starved machine spends a limit without the scenario having had it.
    let tick = Date.now();
    let gap = 0;
    const look = () => {
      gap = Math.max(gap, Date.now() - tick);
      tick = Date.now();
    };
    const clock = setInterval(look, tickMs);
    const stop = (reason: string) => {
      why ??= reason;
      child.kill("SIGKILL");
      // A program the scenario started may hold the pipes open for longer than Electron lives.
      child.stdout.destroy();
      child.stderr.destroy();
      end();
    };
    const stall = setTimeout(() => stop(`no new step for ${stallMs / 1000} s`), stallMs);
    const limit = setTimeout(() => stop(`not done in ${limitMs / 1000} s`), limitMs);
    const end = () => {
      clearTimeout(stall);
      clearTimeout(limit);
      clearInterval(clock);
      look();
      if (why === undefined || output.includes("SCENARIO done")) return resolve({ output });
      const restarted = output.includes("Network service crashed")
        ? " (Chromium's network service restarted)"
        : "";
      const slept =
        gap > gapMs
          ? `; the test process did not run for ${Math.round(gap / 1000)} s (the Mac slept or was starved)`
          : "";
      resolve({ output, stopped: `${why} after "${last}"${restarted}${slept}` });
    };
    const hear = (line: string) => {
      output += `${line}\n`;
      if (line.startsWith("STEP ")) {
        last = line.slice(5);
        stall.refresh();
        console.log(`${name}: ${line}`);
      }
      if (line.startsWith("MEASURE")) console.log(line);
    };
    for (const stream of [child.stdout, child.stderr]) {
      let rest = "";
      stream.setEncoding("utf8");
      stream.on("data", (text: string) => {
        const lines = (rest + text).split("\n");
        rest = lines.pop() ?? "";
        lines.forEach(hear);
      });
      stream.on("close", () => rest && hear(rest));
    }
    // Bun's types give a child process no `on`, though it is an emitter.
    const emitter = child as unknown as EventEmitter;
    emitter.on("error", reject);
    emitter.on("close", end);
  });
}
