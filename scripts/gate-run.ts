/**
 * How the gate runs a command: without blocking, so SIGINT or SIGTERM to the gate's own PID still
 * reaches it. It then stops every process below it, by PID, and the step fails.
 */
import { spawn, spawnSync } from "node:child_process";
import type { EventEmitter } from "node:events";

export class Failed extends Error {
  code: number;
  constructor(message: string, code = 1) {
    super(message);
    this.code = code;
  }
}

export interface Options {
  cwd: string;
  env?: NodeJS.ProcessEnv;
  shell?: boolean;
  /** Keep the command's stderr for the caller and drop its stdout, instead of showing both. */
  quiet?: boolean;
}

export interface Done {
  status: number | null;
  signal: NodeJS.Signals | null;
  error?: Error | undefined;
  stderr: string;
}

/** How long a stopped process has before it is killed: less than `agentry run --limit` gives. */
const GRACE_MS = 3_000;

let interrupted: NodeJS.Signals | undefined;
let stopping: Promise<void> | undefined;

/** The signal the gate was told to stop with, if any. */
export const interruption = () => interrupted;

const send = (pid: number, signal: NodeJS.Signals | 0) => {
  try {
    process.kill(pid, signal);
    return true;
  } catch {
    return false;
  }
};

/** Every process below `root`, by the parent each one names now. */
function below(root: number): number[] {
  const table = spawnSync("ps", ["-A", "-o", "pid=,ppid="], { encoding: "utf8" });
  const rows = (table.stdout ?? "")
    .trim()
    .split("\n")
    .map((line) => line.trim().split(/\s+/).map(Number));
  const found = [root];
  for (const parent of found) {
    for (const [pid, ppid] of rows)
      if (pid && ppid === parent && pid !== table.pid) found.push(pid);
  }
  return found.slice(1);
}

async function stop(pids: number[]) {
  for (const pid of pids) send(pid, "SIGTERM");
  const end = Date.now() + GRACE_MS;
  while (pids.some((pid) => send(pid, 0)) && Date.now() < end) {
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  for (const pid of pids) send(pid, "SIGKILL");
}

/** From here a SIGINT or SIGTERM stops what the gate runs instead of the gate, which reports. */
export function catchSignals() {
  for (const signal of ["SIGINT", "SIGTERM"] as const) {
    process.on(signal, () => {
      interrupted ??= signal;
      stopping ??= stop(below(process.pid));
    });
  }
}

/** Runs a command to its end, or to the end of what a signal to the gate stopped. */
export async function execute(
  command: string,
  args: string[],
  { quiet, ...options }: Options,
): Promise<Done> {
  const done = await new Promise<Done>((resolve) => {
    const child = spawn(command, args, {
      ...options,
      stdio: quiet ? ["ignore", "ignore", "pipe"] : "inherit",
    });
    let stderr = "";
    let error: Error | undefined;
    child.stderr?.setEncoding("utf8").on("data", (text: string) => {
      stderr += text;
    });
    const events = child as unknown as EventEmitter;
    events.on("error", (found: Error) => {
      error = found;
    });
    events.on("close", (status: number | null, signal: NodeJS.Signals | null) =>
      resolve({ status, signal, error, stderr }),
    );
  });
  await stopping;
  return done;
}

/** Runs a command with its output on the gate's, and fails the step with its exit code. */
export async function run(command: string, args: string[], options: Options) {
  const done = await execute(command, args, options);
  if (done.status !== 0) {
    const how = done.error?.message ?? done.signal ?? `exit ${done.status}`;
    throw new Failed(`${[command, ...args].join(" ")}: ${how}`, done.status || 1);
  }
}
