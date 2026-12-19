/**
 * Launch time: from just before `open -g -a` to the first window on screen, sRGB relaunch included (app.ts).
 * The first launch is the cold one when this runs right after a reboot; the rest are warm, for the median.
 */
import { execFileSync } from "node:child_process";
import { type BundleInfo, launch, quit } from "./app.ts";
import { bootTimeMs, LAUNCH_BUDGET_MS, median } from "./lib.ts";

export interface Launches {
  sinceBootSeconds: number;
  first: number;
  warm: number[];
  relaunched: boolean;
}

export async function measureLaunches(app: string, bundle: BundleInfo, warmRuns: number) {
  const sinceBootSeconds = Math.round(
    (Date.now() -
      bootTimeMs(execFileSync("sysctl", ["-n", "kern.boottime"], { encoding: "utf8" }))) /
      1000,
  );
  await quit(app, bundle.bundleId);
  const times: number[] = [];
  let relaunched = true;
  for (let i = 0; i <= warmRuns; i++) {
    const l = launch(app, bundle.bundleId);
    await quit(app, bundle.bundleId);
    if (l.window === null) throw new Error(`launch ${i + 1}: no window within the timeout`);
    times.push(l.window - l.t0);
    // The window must belong to a second pid: the one the sRGB relaunch started.
    relaunched &&= l.pids.length >= 2 && l.windowPid !== l.pids[0];
  }
  const [first = 0, ...warm] = times;
  return { sinceBootSeconds, first, warm, relaunched };
}

export function launchRows(l: Launches): string[] {
  const minutes = (l.sinceBootSeconds / 60).toFixed(1);
  const rows = [
    `| first launch, ${minutes} min after boot (sRGB relaunch ${l.relaunched ? "seen" : "NOT seen"}) | ${l.first} ms | ≤ ${LAUNCH_BUDGET_MS} ms: ${l.first <= LAUNCH_BUDGET_MS ? "pass" : "over"} |`,
  ];
  if (l.warm.length > 0) {
    rows.push(`| warm launch, median of ${l.warm.length} | ${median(l.warm)} ms | |`);
  }
  return rows;
}
