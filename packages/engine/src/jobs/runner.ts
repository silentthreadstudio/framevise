/**
 * The Runner port (S4, ADR 008): a job kind declares its resources from measured peaks and runs
 * through a context the scheduler hands it. The scheduler admits each process the runner starts,
 * not the runner itself, so a slot is held exactly while a job's process lives.
 */
import type { Drew, JobId, MadeFile, Resources } from "@framevise/spec";
import type { Exit, SpawnOptions } from "./proc/index.ts";

export interface RunOptions extends SpawnOptions {
  /**
   * Runs once the job's turn has come, right before the program starts, with nothing awaited in
   * between. A throw starts nothing and fails the job with its message.
   */
  beforeStart?: () => void;
  /**
   * Aborting it stops the process as a cancel does, and once aborted starts none. The job is not
   * cancelled by it: it goes on, and ends as its runner says.
   */
  signal?: AbortSignal;
}

export interface RunContext {
  readonly job: JobId;
  readonly film: string;
  /** Aborts when the job is cancelled; `exec` then stops the process it runs. */
  readonly signal: AbortSignal;
  /**
   * Runs one process under the job's declared resources: waits for its turn in the FIFO queue,
   * holds the resources while the process lives, and frees them when it exits. A light GPU job
   * passes those before it that have to wait, one at a time. The job takes its ticket at submit and every process it starts waits under that same ticket, so a local job
   * keeps its place until it ends, even while it awaits other work first: a chunked render calls
   * this once per chunk, and a job queued behind it starts nothing until the render has finished.
   * A job of a runner with a `provider` is taken to wait on the network whenever it asks for no
   * process, and then holds up none of the jobs behind it. A job runs one process at a time: calling
   * this while another of its processes runs or waits rejects.
   * Called after the job has ended, it runs nothing and resolves with an exit whose `error` says so.
   */
  exec(argv: readonly string[], options?: RunOptions): Promise<Exit>;
  /**
   * Does work under the job's turn that starts no program of its own, such as asking one that is
   * there already: it waits and holds the resources as `exec` does, for as long as `work` takes.
   * `work` ends by itself when `signal` aborts. Rejects when the job is cancelled before its turn.
   */
  hold<T>(work: () => Promise<T>): Promise<T>;
  /** A local TCP port no other job holds, released when the job ends. */
  port(): Promise<number>;
  /** Reports progress from 0 to 1. */
  progress(fraction: number): void;
  /**
   * Journals at once what the job has been charged so far, in total: each call replaces the one
   * before, and the job keeps it however it ends, an engine kill included. A runner with a
   * `provider` calls it with its estimate, `estimated`, before anything that may be charged, and
   * again once the provider says what it took, or once it is certain that nothing was. When the
   * first estimate throws, nothing is counted: the runner must then send nothing. Only that first
   * estimate is checked against the film's cap: a later one is taken as it comes, so a runner
   * that makes a second paid request has nothing that stops it at the cap.
   */
  spend(credits: number, estimated?: boolean): void;
  /**
   * Shows why the job, still queued, waits for something its runner holds back, such as a limit of
   * its own; `undefined` once it waits no more.
   */
  waiting(why: string | undefined): void;
}

/**
 * A failure that says what became of something paid for, such as where it is kept. The job keeps
 * these words even when it was cancelled.
 */
export class PaidError extends Error {}

/** What a run returns: its output and the credits it spent (A19; 0 for local work). */
export interface RunResult {
  /**
   * What the job was charged in all. After `spend()`, a figure lower than the journaled one is
   * ignored: only `spend()` lowers one. A provider's run that names no usable figure, and never
   * called `spend()`, counts at its estimate.
   */
  credits: number;
  /** `credits` is the estimate: the provider gave no figure. */
  estimated?: boolean;
  output?: unknown;
  /** The files it made, kept in its done row of the journal. */
  made?: MadeFile[];
  /** What it drew and in how long, kept in its done row of the journal. */
  drew?: Drew;
}

export interface Runner {
  readonly kind: string;
  /**
   * The account whose credits this kind spends, a key of the film's `budget.credits` such as
   * `comfy-cloud`. Absent for local work, which spends none.
   */
  readonly provider?: string;
  /** The job's declaration for this input; throws when the input is not this kind's. */
  resources(input: unknown): Resources;
  run(input: unknown, ctx: RunContext): Promise<RunResult>;
}
