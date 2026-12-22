/**
 * Headroom for the owner's own work (ADR 008): heavy GPU jobs pause, not fail, while the machine
 * is loaded. The thresholds are the guard every lab lane used: load above 20 or free memory under
 * 30 %.
 */
import { execFile } from "node:child_process";
import { freemem, loadavg, platform, totalmem } from "node:os";
import { childEnv } from "./proc/port.ts";

export interface MachineLoad {
  /** The 1-minute load average. */
  load: number;
  /** System-wide free memory, as a percentage. */
  freePct: number;
}

export interface Headroom {
  read: () => Promise<MachineLoad>;
  maxLoad: number;
  minFreePct: number;
  /** How long a paused job waits before the load is read again. */
  recheckMs: number;
}

export const DEFAULT_HEADROOM: Headroom = {
  read: readMachineLoad,
  maxLoad: 20,
  minFreePct: 30,
  recheckMs: 20_000,
};

/** Why heavy jobs pause now, or `undefined` when there is room. */
export function pauseReason(at: MachineLoad, headroom: Headroom): string | undefined {
  if (at.load > headroom.maxLoad) {
    return `paused: load ${at.load.toFixed(1)} is above ${headroom.maxLoad}`;
  }
  if (at.freePct < headroom.minFreePct) {
    return `paused: free memory ${Math.round(at.freePct)} % is under ${headroom.minFreePct} %`;
  }
  return undefined;
}

/**
 * Reads the load average and free memory. On macOS `os.freemem()` counts only never-used pages,
 * so the free percentage comes from `kern.memorystatus_level`, the figure `memory_pressure`
 * prints.
 */
export async function readMachineLoad(): Promise<MachineLoad> {
  const load = loadavg()[0] ?? 0;
  if (platform() !== "darwin") return { load, freePct: (freemem() / totalmem()) * 100 };
  const level = await new Promise<string>((resolve, reject) =>
    execFile("sysctl", ["-n", "kern.memorystatus_level"], { env: childEnv() }, (error, stdout) =>
      error ? reject(error) : resolve(String(stdout)),
    ),
  );
  const freePct = Number.parseInt(level, 10);
  if (!Number.isFinite(freePct)) throw new Error(`kern.memorystatus_level read "${level.trim()}"`);
  return { load, freePct };
}
