/**
 * Shared pieces for the jobs suites: the process adapters this runtime can load, a spawn that
 * records when each process starts and exits, fake job kinds that run `children/sleeper.ts`, and a
 * way to read the journal's job history in order.
 */
import { join } from "node:path";
import type { Job, Resources } from "@framevise/spec";
import type { Exit, Runner, Spawn } from "../../src/jobs/index.ts";
import { openDb } from "../../src/journal/db/node.ts";
import { waitMs } from "../helpers/spawning.ts";

export const SLEEPER = join(import.meta.dirname, "children", "sleeper.ts");

/** Longer than a test may take: a sleeper that runs until it is stopped or `finish`ed. */
export const HELD_MS = 60_000;

export const SPAWNS: { name: string; spawn: Spawn }[] = [
  ...(process.versions.bun
    ? [{ name: "bun", spawn: (await import("../../src/jobs/proc/bun.ts")).spawn }]
    : []),
  { name: "node", spawn: (await import("../../src/jobs/proc/node.ts")).spawn },
];

/** A machine with room to spare, so only the declarations decide. */
export const IDLE = { read: async () => ({ load: 0, freePct: 100 }) };

export interface Run {
  /** The fake job's label, its first argument after the sleeper's own. */
  label: string;
  pid: number;
  start: number;
  /** What it printed to stdout so far. */
  lines: string[];
  /** Set once the process has exited. */
  exit?: number;
}

/** Wraps `spawn` to record every process: its label, when it started and when it exited. */
export function recording(spawn: Spawn) {
  const runs: Run[] = [];
  const waiting: { label: string; resolve: (run: Run) => void }[] = [];
  const ready: { label: string; resolve: (run: Run) => void }[] = [];
  const wrapped: Spawn = (argv, options = {}) => {
    const lines: string[] = [];
    const label = argv.at(-1) ?? "";
    const proc = spawn(argv, {
      ...options,
      onLine: (line) => {
        lines.push(line);
        options.onLine?.(line);
        if (line.startsWith("pid "))
          for (const w of ready.filter((w) => w.label === label)) w.resolve(run);
      },
    });
    const run: Run = { label, pid: proc.pid, start: performance.now(), lines };
    runs.push(run);
    for (const w of waiting.filter((w) => w.label === run.label)) w.resolve(run);
    void proc.exited.then(() => {
      run.exit = performance.now();
    });
    return proc;
  };
  /** Resolves once the sleeper with this label has printed its pid, so its handlers are set. */
  const isReady = (label: string): Promise<Run> => {
    const found = runs.find((r) => r.label === label && r.lines.some((l) => l.startsWith("pid ")));
    return found
      ? Promise.resolve(found)
      : new Promise((resolve) => ready.push({ label, resolve }));
  };
  return {
    spawn: wrapped,
    runs,
    /** Resolves once a process with this label has started. */
    started(label: string): Promise<Run> {
      const found = runs.find((r) => r.label === label);
      return found
        ? Promise.resolve(found)
        : new Promise((resolve) => waiting.push({ label, resolve }));
    },
    ready: isReady,
    /** Ends the sleep of the one with this label: it exits 0. */
    async finish(label: string): Promise<void> {
      process.kill((await isReady(label)).pid, "SIGUSR2");
    },
  };
}

/** Input for a fake job: `chunks` processes of `ms` each, labelled for the recording. */
export interface FakeInput {
  label: string;
  ms: number;
  chunks?: number;
  flags?: string[];
  credits?: number;
}

/**
 * A fake job kind with fixed resources: it runs one sleeper per chunk, each labelled
 * `<label>#<chunk>`, and fails when one does not exit 0.
 */
export function fakeRunner(kind: string, resources: Resources): Runner {
  return {
    kind,
    resources: () => resources,
    async run(raw, ctx) {
      const input = raw as FakeInput;
      for (let i = 1; i <= (input.chunks ?? 1); i++) {
        const exit: Exit = await ctx.exec([
          process.execPath,
          SLEEPER,
          String(input.ms),
          ...(input.flags ?? []),
          `${input.label}#${i}`,
        ]);
        if (exit.code !== 0)
          throw new Error(`${input.label}#${i} ended ${exit.code ?? exit.signal}`);
      }
      return { credits: input.credits ?? 0 };
    },
  };
}

export const FAKES = {
  heavy: fakeRunner("fake.heavy", { memGb: 1, gpu: "heavy" }),
  light: fakeRunner("fake.light", { memGb: 3, gpu: "light" }),
  big: fakeRunner("fake.big", { memGb: 6, gpu: "none" }),
};

/** Whether two recorded processes were alive at the same time. */
export function overlap(a: Run, b: Run): boolean {
  const aEnd = a.exit ?? Number.POSITIVE_INFINITY;
  const bEnd = b.exit ?? Number.POSITIVE_INFINITY;
  return a.start < bEnd && b.start < aEnd;
}

/** Whether a process with this pid is still alive. */
export function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/** Waits until `pid` is gone, up to `ms`; resolves whether it went. */
export async function gone(pid: number, ms = waitMs()): Promise<boolean> {
  const until = performance.now() + ms;
  while (alive(pid)) {
    if (performance.now() > until) return false;
    await new Promise((r) => setTimeout(r, 20));
  }
  return true;
}

/** Every job row of a closed journal, oldest first: the history, not only each job's latest. */
export function jobHistory(path: string, film: string): (Job & { seq: number })[] {
  const db = openDb(path);
  try {
    return db
      .prepare("SELECT seq, body FROM log WHERE film = ? AND kind = 'job' ORDER BY seq")
      .all(film)
      .map((row) => ({ ...(JSON.parse(String(row.body)) as Job), seq: Number(row.seq) }));
  } finally {
    db.close();
  }
}
