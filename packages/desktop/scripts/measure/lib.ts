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

/** The nearest-rank percentile: `p` from 0 to 100. */
export function percentile(values: readonly number[], p: number): number {
  if (values.length === 0) throw new Error("percentile of no values");
  const sorted = [...values].sort((a, b) => a - b);
  const rank = Math.ceil((p / 100) * sorted.length);
  return sorted[Math.min(sorted.length, Math.max(1, rank)) - 1] as number;
}

/** The share of `values` above `limit`, from 0 to 1. */
export function shareOver(values: readonly number[], limit: number): number {
  if (values.length === 0) throw new Error("share of no values");
  return values.filter((v) => v > limit).length / values.length;
}

/** New pictures a second: a picture presented again, at the same media time, is not a new one. */
export function newPicturesPerSecond(mediaTimes: readonly number[], ms: number): number {
  const fresh = mediaTimes.filter((t, i) => i === 0 || t !== mediaTimes[i - 1]).length;
  return (fresh * 1000) / ms;
}

/** Where a scripted drag is after `ms`, from 0 to 1 and back again, once every `period` ms. */
export function sweep(ms: number, period: number): number {
  const phase = (ms % period) / period;
  return phase <= 0.5 ? phase * 2 : 2 - phase * 2;
}

/**
 * The half seconds of a sound at which playing is heard at once: every 50 ms from there on, for
 * `span` seconds, has a sample above `threshold`.
 */
export function loudStarts(
  samples: Int16Array,
  rate: number,
  span = 0.5,
  threshold = 600,
): number[] {
  const block = Math.round(rate / 20);
  const blocks = Math.round(span * 20);
  const loud = Array.from({ length: Math.floor(samples.length / block) }, (_, i) =>
    samples.subarray(i * block, (i + 1) * block).some((v) => Math.abs(v) > threshold),
  );
  const starts: number[] = [];
  for (let i = 0; i + blocks <= loud.length; i += 10) {
    if (loud.slice(i, i + blocks).every(Boolean)) starts.push(i / 20);
  }
  return starts;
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
