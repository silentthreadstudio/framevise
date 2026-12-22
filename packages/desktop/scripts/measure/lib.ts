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

/** The measured values of one run. Null: asked for and not measured, which passes no budget. */
export type Values = Record<string, number | null>;

/** A median and a p95, or neither when any sample asked for is missing. */
function timing(label: string, times: readonly number[], asked: number): Values {
  const whole = asked > 0 && times.length === asked;
  return {
    [`${label}: median, ms`]: whole ? median(times) : null,
    [`${label}: p95, ms`]: whole ? percentile(times, 95) : null,
  };
}

export const seekValues = (times: readonly number[], asked: number): Values => ({
  ...timing("seek", times, asked),
  "seek: no picture in 8 s": asked - times.length,
});

export const keyValues = (
  picture: readonly number[],
  sound: readonly number[],
  asked: number,
): Values => ({
  ...timing("space to picture", picture, asked),
  ...timing("space to sound", sound, asked),
  "space: presses unanswered": asked * 2 - picture.length - sound.length,
});

const distinct = (mediaTimes: readonly number[]) => new Set(mediaTimes).size;

/** What five seconds of play showed. A video that never moved says nothing about redraws. */
export function playValues(seen: { times: number[]; ticks: number; commits: number }, ms: number) {
  const played = distinct(seen.times) > 1;
  return {
    "commits in 5 s of play": played ? seen.commits : null,
    "hidden window: screen ticks/s": (seen.ticks * 1000) / ms,
    "hidden window: pictures/s in play": played ? newPicturesPerSecond(seen.times, ms) : null,
  } satisfies Values;
}

/** What a drag showed. One that brought no new picture drew nothing whose cost could be read. */
export function dragValues(
  seen: { times: number[]; gaps: number[]; tasks: number[] },
  ms: number,
): Values {
  const moved = distinct(seen.times) > 1 && seen.gaps.length > 0;
  return {
    "drag: new pictures/s": newPicturesPerSecond(seen.times, ms),
    // A 60 Hz frame is 16.7 ms; the clock jitters by under 1 ms.
    "drag: frames over 16.7 ms, %": moved ? shareOver(seen.gaps, 17.7) * 100 : null,
    "drag: tasks over 50 ms": moved ? seen.tasks.length : null,
    "drag: longest task, ms": moved ? Math.max(0, ...seen.tasks) : null,
  };
}

/** A budget: the limit, and whether the value has to be at most it (else at least it). */
export type Budget = [limit: number, atMost: boolean];

/** The median of the runs and its verdict. A run that is missing or has no value gives neither. */
export function judge(values: readonly (number | null)[], asked: number, budget?: Budget) {
  const known = values.filter((v): v is number => v !== null && Number.isFinite(v));
  const mid = known.length === asked && asked > 0 ? median(known) : null;
  const limit = budget ? `${budget[1] ? "≤" : "≥"} ${budget[0]}: ` : "";
  if (mid === null) return { mid, verdict: `${limit}not measured` };
  if (!budget) return { mid, verdict: "" };
  const met = budget[1] ? mid <= budget[0] : mid >= budget[0];
  return { mid, verdict: `${limit}${met ? "pass" : "over"}` };
}

/** Which of the measured files a target plays; the prototype's own media is none of them. */
export function variantOf(target: string) {
  const name = target.replace(/^proto-/, "");
  if (name === "one" || name === "three" || name === "long" || name === "tall") return name;
  if (name === "half" || name === "tall-half") return "half";
  if (name === "quarter" || name === "tall-quarter") return "quarter";
  throw new Error(`no film for the target "${target}"`);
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
