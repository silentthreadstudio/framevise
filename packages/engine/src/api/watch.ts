/**
 * An engine whose socket or lock is deleted, or is another engine's, cannot be reached again, so it
 * ends rather than run on with its jobs. Ending a well engine would lose a long render, so the loss
 * must hold for `LOOKS_TO_LOSE` looks in a row, and anything that casts doubt starts the count
 * again: a disk that does not answer or answers late, and a gap between looks, which is a Mac that
 * slept or a clock that jumped.
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import type { Owned } from "./owned.ts";

export const LOOK_EVERY_MS = 10_000;
/** A loss seen this many looks in a row is taken as one: a minute at the pace above. */
export const LOOKS_TO_LOSE = 6;

export interface WatchOptions {
  everyMs?: number;
  /** The wall clock, ms. */
  now?: () => number;
}

/**
 * Looks at `files` until the returned function is called, and calls `lost` once, with the reason in
 * words. Its timer does not keep the process alive.
 */
export function watchFiles(
  files: readonly Owned[],
  lost: (why: string) => void,
  { everyMs = LOOK_EVERY_MS, now = Date.now }: WatchOptions = {},
): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;
  let count = 0;
  let last = now();
  /** A time between two readings that no healthy wait or look takes. */
  const odd = (ms: number) => ms < 0 || ms > 2 * everyMs;

  const look = async () => {
    const began = now();
    if (odd(began - last)) count = 0;
    const seen = await Promise.all(files.map(async (file) => ({ file, at: await file.look() })));
    if (stopped) return;
    last = now();
    const missing = seen.filter(({ at }) => at !== "ours");
    const doubt = odd(last - began) || missing.some(({ at }) => at === "unknown");
    count = doubt || missing.length === 0 ? 0 : count + 1;
    if (count < LOOKS_TO_LOSE) return next();
    const what = missing.map(({ file, at }) => {
      const how = at === "gone" ? "is gone" : "is another engine's";
      return `${basename(file.path)} ${how}`;
    });
    const home = dirname(missing[0]?.file.path ?? "");
    lost(`${what.join(" and ")} in ${home}, ${count} looks in a row`);
  };

  const next = () => {
    timer = setTimeout(() => void look(), everyMs);
    timer.unref();
  };
  next();
  return () => {
    stopped = true;
    clearTimeout(timer);
  };
}

/**
 * Says why, then ends this engine the way `kill` would, so its process stops and exits as `main.ts`
 * has it, and takes with it any program still running. A process that hosts an engine and handles
 * no SIGTERM only has the engine stopped.
 */
export function endEngine(
  home: string,
  why: string,
  stop: () => Promise<void>,
  log: (message: string) => void,
): void {
  sayStopping(home, why, log);
  if (process.listenerCount("SIGTERM") === 0) {
    stop().catch((e: unknown) => log(`could not stop: ${e instanceof Error ? e.message : e}`));
    return;
  }
  process.once("exit", killChildren);
  process.kill(process.pid, "SIGTERM");
}

/** Where an engine of `home` that stops itself writes why. */
export function noteFor(home: string): string {
  const tag = createHash("sha256").update(home).digest("hex").slice(0, 8);
  return join(tmpdir(), `framevise-stopped-${basename(home)}-${tag}.txt`);
}

/**
 * Logs why the engine stops, and keeps that line in the temporary folder too: the log of a deleted
 * home goes with it. One small file for each home, written over the last one.
 */
function sayStopping(home: string, why: string, log: (message: string) => void): void {
  const note = noteFor(home);
  const line = `stopping: ${why}`;
  const said = `${line}; also written to ${note}`;
  try {
    // Made anew, never written through what stands there: the folder can be everyone's.
    rmSync(note, { force: true });
    writeFileSync(note, `${new Date().toISOString()} framevise engine: ${said}\n`, {
      flag: "wx",
      mode: 0o600,
    });
    log(said);
  } catch {
    log(line);
  }
}

/**
 * Stopping waits for the jobs' processes; this ends the others, such as a page being drawn for a
 * still's check, which would outlive the engine. Each leads a group of its own.
 */
function killChildren(): void {
  let table: string;
  try {
    table = execFileSync("/bin/ps", ["-A", "-o", "pid=,ppid="], { encoding: "utf8" });
  } catch {
    return;
  }
  for (const line of table.split("\n")) {
    const [pid, parent] = line.trim().split(/\s+/).map(Number);
    if (!pid || parent !== process.pid) continue;
    for (const target of [-pid, pid]) {
      try {
        process.kill(target, "SIGKILL");
      } catch {}
    }
  }
}
