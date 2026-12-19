/**
 * Pure helpers for the measure scripts: parsing what `ps`, `footprint` and `sysctl` print, and the arithmetic.
 * Everything that runs a program lives in app.ts and the measure files.
 */
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";

export const MIB = 1024 * 1024;

/** ADR 004's size budget for the installed app (the spike's 320 MiB, engine stub included). */
export const APP_BUDGET_MIB = 320;

/** The idle memory budget, in MB of summed footprint (ADR 004, spike condition 4). */
export const FOOTPRINT_BUDGET_MB = 300;

/** The launch-time target the spike measured against (check 4: ≤ 1.5 s). */
export const LAUNCH_BUDGET_MS = 1500;

export const mib = (bytes: number) => bytes / MIB;
export const mb = (bytes: number) => bytes / 1_000_000;

export function median(values: readonly number[]): number {
  if (values.length === 0) throw new Error("median of no values");
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const hi = sorted[mid] as number;
  return sorted.length % 2 === 1 ? hi : ((sorted[mid - 1] as number) + hi) / 2;
}

/**
 * The pids of every process running from inside `app`: main and its helpers. `ps` is the output of
 * `ps -axo pid=,comm=`, whose `comm` is the full executable path.
 */
export function pidsInside(ps: string, app: string): number[] {
  const prefix = `${app.replace(/\/+$/, "")}/Contents/`;
  const pids: number[] = [];
  for (const line of ps.split("\n")) {
    const m = /^\s*(\d+)\s+(.+)$/.exec(line);
    if (m?.[1] && m[2]?.startsWith(prefix)) pids.push(Number(m[1]));
  }
  return pids;
}

export interface ProcessFootprint {
  name: string;
  pid: number;
  bytes: number;
}

/** Per-process phys_footprint from `footprint -j`, summed the way the spike summed it (check 5). */
export function footprintOf(json: unknown): { processes: ProcessFootprint[]; total: number } {
  const list = (json as { processes?: unknown }).processes;
  if (!Array.isArray(list)) throw new Error("footprint JSON has no processes array");
  const processes = list.map((p: { name?: unknown; pid?: unknown; footprint?: unknown }) => {
    if (typeof p.footprint !== "number" || typeof p.pid !== "number") {
      throw new Error("footprint JSON process without a numeric pid and footprint");
    }
    return { name: String(p.name ?? ""), pid: p.pid, bytes: p.footprint };
  });
  return { processes, total: processes.reduce((sum, p) => sum + p.bytes, 0) };
}

/** Boot time in epoch ms from `sysctl -n kern.boottime` (`{ sec = 1766160000, usec = 5 } Fri Dec …`). */
export function bootTimeMs(sysctl: string): number {
  const m = /sec\s*=\s*(\d+),\s*usec\s*=\s*(\d+)/.exec(sysctl);
  if (!m?.[1] || !m[2]) throw new Error(`cannot read kern.boottime from: ${sysctl.trim()}`);
  return Number(m[1]) * 1000 + Math.floor(Number(m[2]) / 1000);
}

/** The SHA-256 of a file, as `shasum -a 256` prints it. */
export function sha256File(path: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = createHash("sha256");
    createReadStream(path)
      .on("data", (chunk) => hash.update(chunk))
      .on("error", reject)
      .on("end", () => resolve(hash.digest("hex")));
  });
}
