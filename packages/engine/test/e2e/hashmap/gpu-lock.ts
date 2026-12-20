/**
 * The owner's lab GPU lock, as `projects/overnight/gpu-lock.sh` takes it: slot `i` is the folder
 * `<base>.<i>` holding a `pid` file, made with an exclusive mkdir; a slot whose pid is dead is
 * stale and removed. A lab job takes any one slot; a proof 3 render takes every slot, so it never
 * runs beside a lab GPU job. Slots are kept as they come until all are held, so a busy lab cannot
 * starve the render, and a live holder is never touched.
 */
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export const LAB_LOCK = "/private/tmp/framevise-gpu.lock";

export interface GpuLockOptions {
  /** The slots' common prefix; the lab's by default. */
  base?: string;
  /** How many slots the machine has (the lab's GPU_SLOTS, 2 by default). */
  slots?: number;
  /** How long to wait for every slot before giving up and letting go of those held. */
  waitMs: number;
  pollMs?: number;
}

const pidFile = (slot: string) => join(slot, "pid");

/** The pid written in a slot, or undefined when its file is missing or not yet written. */
function holder(slot: string): number | undefined {
  try {
    const text = readFileSync(pidFile(slot), "utf8").trim();
    return text === "" ? undefined : Number(text);
  } catch {
    return undefined;
  }
}

function alive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as { code?: unknown }).code === "EPERM";
  }
}

/** Takes the slot when it is free or stale; true when it is now this process's. */
function take(slot: string): boolean {
  const pid = holder(slot);
  if (pid !== undefined && !alive(pid)) rmSync(slot, { recursive: true, force: true });
  try {
    mkdirSync(slot);
  } catch {
    return false;
  }
  writeFileSync(pidFile(slot), `${process.pid}\n`);
  return true;
}

/** Removes the slots this process holds; a slot another process holds is left alone. */
function letGo(slots: readonly string[]): void {
  for (const slot of slots) {
    if (holder(slot) === process.pid) rmSync(slot, { recursive: true, force: true });
  }
}

/** Holds every GPU slot; resolves with the release. Throws, holding none, when `waitMs` runs out. */
export async function holdGpu(options: GpuLockOptions): Promise<() => void> {
  const base = options.base ?? LAB_LOCK;
  const count = options.slots ?? Number(process.env.GPU_SLOTS ?? 2);
  const all = Array.from({ length: count }, (_, i) => `${base}.${i + 1}`);
  const held = new Set<string>();
  const deadline = Date.now() + options.waitMs;
  for (;;) {
    for (const slot of all) if (!held.has(slot) && take(slot)) held.add(slot);
    if (held.size === all.length) return () => letGo(all);
    if (Date.now() >= deadline) {
      letGo([...held]);
      const busy = all.filter((s) => !held.has(s)).map((s) => `${s} (pid ${holder(s) ?? "?"})`);
      throw new Error(`the GPU lock stayed busy for ${options.waitMs} ms: ${busy.join(", ")}`);
    }
    await new Promise((resolve) => setTimeout(resolve, options.pollMs ?? 1000));
  }
}
