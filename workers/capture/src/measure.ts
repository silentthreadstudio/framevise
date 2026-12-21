/** What a take costs: the peak memory of the worker with its browser, and content hashes. */
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

export const sha256 = (data: string | Uint8Array) =>
  createHash("sha256").update(data).digest("hex");

/** One hash over every file of a folder, names included, in name order. */
export function hashFolder(folder: string): { sha256: string; bytes: number } {
  const hash = createHash("sha256");
  let bytes = 0;
  const names = readdirSync(folder, { recursive: true, encoding: "utf8" }).sort();
  for (const name of names) {
    const path = join(folder, name);
    if (!statSync(path).isFile()) continue;
    const data = readFileSync(path);
    bytes += data.length;
    hash.update(`${relative(folder, path)}\0${sha256(data)}\n`);
  }
  return { sha256: hash.digest("hex"), bytes };
}

/** `root` and every process below it, from `ps` rows of pid, parent pid and resident KiB. */
export function tree(table: string, root: number): { pid: number; rss: number }[] {
  const rows = table
    .trim()
    .split("\n")
    .map((line) => line.trim().split(/\s+/).map(Number) as [number, number, number]);
  const found = rows.filter(([pid]) => pid === root);
  for (let i = 0; i < found.length; i++) {
    const parent = found[i]?.[0];
    found.push(...rows.filter(([, ppid]) => ppid === parent));
  }
  return found.map(([pid, , rss]) => ({ pid, rss }));
}

/**
 * Samples the resident memory of this process and everything below it. Shared pages count once per
 * process, so the peak reads high. `null` where there is no `ps`.
 */
export function watchMemory(everyMs = 500): () => number | null {
  let peak = 0;
  const sample = () => {
    const ps = execFile("ps", ["-axo", "pid=,ppid=,rss="], (error, stdout) => {
      if (error) return;
      const own = tree(stdout, process.pid).filter((p) => p.pid !== ps.pid);
      peak = Math.max(
        peak,
        own.reduce((sum, p) => sum + p.rss, 0),
      );
    });
  };
  sample();
  const timer = setInterval(sample, everyMs);
  return () => {
    clearInterval(timer);
    return peak === 0 ? null : Math.round(peak / 1024);
  };
}
