/** Idle memory as summed phys_footprint over the app's processes (ADR 004, spike check 5: 60 s idle). */
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { appPids, type BundleInfo, launch, quit } from "./app.ts";
import { FOOTPRINT_BUDGET_MB, footprintOf, mb, type ProcessFootprint } from "./lib.ts";

export interface Idle {
  idleSeconds: number;
  processes: ProcessFootprint[];
  total: number;
}

export async function measureIdle(app: string, bundle: BundleInfo, idleSeconds: number) {
  await quit(app, bundle.bundleId);
  const started = launch(app, bundle.bundleId);
  if (started.window === null) throw new Error(`${app} opened no window`);
  await sleep(idleSeconds * 1000);
  const pids = appPids(app);
  const dir = mkdtempSync(join(tmpdir(), "framevise-footprint-"));
  try {
    const file = join(dir, "footprint.json");
    execFileSync("footprint", ["-j", file, ...pids.flatMap((pid) => ["-p", String(pid)])], {
      stdio: "ignore",
    });
    return { idleSeconds, ...footprintOf(JSON.parse(readFileSync(file, "utf8"))) };
  } finally {
    rmSync(dir, { recursive: true, force: true });
    await quit(app, bundle.bundleId);
  }
}

export function idleRows(idle: Idle): string[] {
  const total = mb(idle.total);
  const verdict = total <= FOOTPRINT_BUDGET_MB ? "pass" : "over";
  return [
    ...idle.processes.map(
      (p) => `| footprint · ${p.name} (pid ${p.pid}) | ${mb(p.bytes).toFixed(1)} MB | |`,
    ),
    `| idle footprint, summed, after ${idle.idleSeconds} s | ${total.toFixed(1)} MB | ≤ ${FOOTPRINT_BUDGET_MB} MB: ${verdict} |`,
  ];
}
