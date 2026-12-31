/**
 * The job scheduler (ADR 008): every heavy job passes through one FIFO queue of tickets. A job that
 * spends credits is refused at submit when the film has no cap for its provider, or when its
 * estimate would pass that cap; opening a budget gate instead comes with the process engine. A ticket
 * is admitted when the running declarations leave room for it: the memory budget, a GPU slot for
 * a GPU-heavy job, nothing else beside an exclusive one, and headroom for the owner's own work.
 * A job takes its ticket at submit and keeps it until it ends: every process it starts waits under
 * that ticket, so a job keeps its place before and between processes and the jobs behind it wait.
 * A light GPU job is the first exception: it takes seconds and somebody waits for it, so it passes
 * the jobs before it that have to wait, one at a time.
 * A job that spends a provider's credits is the other: while it asks for no process it waits
 * on the network, and the jobs behind it start as they fit. Its credits are journaled as soon as
 * its runner reports them, and count toward the cap however the job ends. A record the journal
 * refuses once a job has ended is kept here, counts at the higher of the two figures, and is
 * written again until the journal takes it. A refused write that only shows how a job goes is
 * logged and nothing else. The cap is checked at submit, and again right before a paid request is
 * sent, against what is charged by then. Nothing is sent without one: a film with no cap for the
 * provider, a cap of 0, one written under another spelling of the provider's name and a cap that
 * cannot be read all refuse the job.
 *
 * Which figure counts for a job:
 * - the provider's figure replaces the estimate, also when it is lower;
 * - what a run returns never lowers a journaled figure, and an estimate never replaces a
 *   provider's: only `spend()` lowers one;
 * - of a figure the journal refused and the one it holds, the higher counts;
 * - a waiting job reserves its estimate against later submits, and nothing at the check right
 *   before a request is sent;
 * - only a job's first estimate is checked against the cap (see `runner.ts`).
 *
 * A row left `queued` or `running` by an engine that died is closed as `failed`, and says what may
 * have been charged: as the engine starts, for each film listed under `FILMS`, and at a film's
 * first job for a journal written before that list.
 *
 * The slot a process takes is held by that process and freed only when the engine sees it exit,
 * never because a client went away. Each job's status lands in the journal.
 */
import { randomUUID } from "node:crypto";
import { Drew, type Job, type JobId, type JobRequest, type Resources } from "@framevise/spec";
import { shownKey } from "../film/caps.ts";
import type { Journal } from "../journal/index.ts";
import { attended } from "../media/exec.ts";
import { DEFAULT_HEADROOM, type Headroom, pauseReason } from "./headroom.ts";
import { portPool } from "./ports.ts";
import { type Exit, type Proc, runtimeSpawn, type Spawn, type SpawnOptions } from "./proc/index.ts";
import { PaidError, type RunContext, type Runner, type RunOptions } from "./runner.ts";

/** What framevise may use on this machine; `framevise doctor` measures it, the owner confirms. */
export interface Machine {
  memBudgetGb: number;
  /** Heavy GPU jobs that may run at once; 1 on a 16 GB Mac. */
  gpuSlots?: number;
}

export const DEFAULT_GPU_SLOTS = 1;
/** How long a cancelled job's process has after SIGTERM before it gets SIGKILL. */
export const DEFAULT_KILL_GRACE_MS = 5_000;
/** A charge of more than this many times its job's estimate is said to the owner in words. */
export const FAR_ABOVE_ESTIMATE = 20;
/**
 * Where the journal lists the films that have had a job, one row each, so that an engine that
 * starts finds what an earlier one left. No film folder has this name.
 */
const FILMS = "/films";

/** Memory that is held while no job uses it, only so that a next one starts sooner. */
export interface Idle {
  /** GB. */
  memGb(): number;
  /** Gives at least `gb` of it back, last what a job of this `kind` may use; resolves once it is free. */
  free(gb: number, kind: string): Promise<void>;
}

export interface SchedulerOptions {
  journal: Journal;
  runners: readonly Runner[];
  machine: Machine;
  spawn?: Spawn;
  headroom?: Partial<Headroom>;
  killGraceMs?: number;
  /** Asked to give its memory back before a job starts that would not fit beside it. */
  idle?: Idle;
  /**
   * The film's credit caps by provider (its `budget.credits`), read afresh at each call: a film
   * with none is `{}`, and nothing is sent for it. Required when a runner has a provider. A reader
   * throws for a film it cannot read; that, and an answer that is not a record of finite numbers
   * of zero or more, sends nothing.
   */
  creditCaps?: (film: string) => Readonly<Record<string, number>>;
  /** Where a runner's bug is reported, such as a process started after its job ended; stderr by default. */
  log?: (message: string) => void;
}

export interface SubmitOptions {
  /** Cancels the job when it aborts; its process is stopped, and its slot freed once it exits. */
  signal?: AbortSignal;
}

/** How a job ended: its final record (done, failed, cancelled or refused) and, when done, its output. */
export interface JobResult {
  job: Job;
  output?: unknown;
}

export interface JobHandle {
  readonly id: JobId;
  /** Settles when the job has ended and every process it started has exited. Never rejects. */
  readonly done: Promise<JobResult>;
  cancel(): void;
}

export interface Scheduler {
  /**
   * Queues a job and returns at once; throws for a kind with no runner or input it refuses. A job
   * over the film's credit cap is journaled `refused` with its reason. Refused here it never runs;
   * one over the cap only when its paid request is due has started, and sends no such request.
   */
  submit(request: JobRequest, options?: SubmitOptions): JobHandle;
  /** Cancels every job, waits until each of its processes has exited, then stops. */
  close(): Promise<void>;
}

interface LiveJob {
  readonly id: JobId;
  readonly film: string;
  readonly kind: string;
  readonly resources: Resources;
  readonly provider: string | undefined;
  readonly abort: AbortController;
  readonly procs: Set<Proc>;
  readonly ports: Set<number>;
  record: Job;
  /** What the runner says the job was charged; every record written from then on carries it. */
  spent: { credits: number; estimated?: boolean } | undefined;
  /** The last record's reason without what it says of the charge. */
  why: string | undefined;
  /** A process started after the job ended has been logged. */
  lateLogged: boolean;
  /** Why the job's first request was stopped, by the cap or its estimate; nothing was sent. */
  unsent: string | undefined;
  /** Why the scheduler failed the job (a runner's bug); the job was stopped as if cancelled. */
  failure: string | undefined;
}

/** A cap a job may spend under, or why the film has none. */
type Cap = { cap: number } | { none: string };

/** A job's place in the queue, taken at submit and given back when the job ends. */
interface Ticket {
  readonly job: LiveJob;
  /**
   * Set while the job waits to start a process: resolves `true` when admitted, `false` when the
   * job was cancelled first. Unset while a process runs or the job is before or between processes.
   */
  admit: ((admitted: boolean) => void) | undefined;
  /** A process of the job holds the job's resources. */
  running: boolean;
  /** The job was cancelled or ended: the ticket goes as soon as no process of the job runs. */
  leaving: boolean;
}

const BEHIND_PAUSED = "waiting behind a paused GPU job";

const CANCELLED: Exit = { code: null, signal: null, stderr: "", error: "cancelled" };

export function createScheduler(options: SchedulerOptions): Scheduler {
  const { journal, machine } = options;
  const gpuSlots = machine.gpuSlots ?? DEFAULT_GPU_SLOTS;
  if (!(machine.memBudgetGb > 0)) throw new RangeError("machine.memBudgetGb must be above 0");
  if (!Number.isInteger(gpuSlots) || gpuSlots < 1) {
    throw new RangeError("machine.gpuSlots must be a whole number of at least 1");
  }
  const spawn = options.spawn ?? runtimeSpawn;
  const headroom: Headroom = { ...DEFAULT_HEADROOM, ...options.headroom };
  const killGraceMs = options.killGraceMs ?? DEFAULT_KILL_GRACE_MS;
  const sink = options.log ?? ((message) => console.error(`framevise engine: ${message}`));
  /** A log that throws must not cut short what the engine does next, such as keeping a figure. */
  const log = (message: string) => {
    try {
      sink(message);
    } catch {
      // There is nowhere left to say it.
    }
  };
  const runners = new Map(options.runners.map((r) => [r.kind, r]));
  for (const { kind, provider } of options.runners) {
    if (provider !== undefined && !options.creditCaps) {
      throw new Error(`${kind} spends ${provider} credits: a scheduler with it needs creditCaps`);
    }
  }
  const ports = portPool();

  const live = new Map<JobId, { job: LiveJob; done: Promise<JobResult> }>();
  /** Every job's ticket in submit order, running or not, until the job ends. */
  let queue: Ticket[] = [];
  /** Ended jobs whose last record the journal refused, with what it holds still to be written. */
  const owed = new Map<JobId, { film: string; provider: string | undefined; record: Job }>();
  let rewrite: ReturnType<typeof setTimeout> | undefined;
  let closed = false;
  let recheck: ReturnType<typeof setTimeout> | undefined;

  const write = (job: LiveJob, next: Omit<Job, "id" | "kind">): Job => {
    const said = farAbove(job, next.reason);
    job.why = next.reason;
    job.record = {
      id: job.id,
      kind: job.kind,
      ...next,
      ...(said ? { reason: said, farAbove: true } : {}),
      ...job.spent,
    };
    journal.appendJob(job.film, job.record);
    return job.record;
  };

  /** `reason` with what to say of a charge far above the estimate, or `undefined` for none due. */
  const farAbove = (job: LiveJob, reason: string | undefined): string | undefined => {
    const credits = job.spent?.credits ?? 0;
    const estimate = job.resources.credits ?? 0;
    if (!(credits > FAR_ABOVE_ESTIMATE * estimate)) return undefined;
    const { provider, kind } = job;
    const reported =
      `${provider ?? `the ${kind} runner`} reported ${credits} credits, more than ` +
      `${FAR_ABOVE_ESTIMATE} times the ${estimate} this job was estimated at`;
    // Local work has no account: no cap counts what it reports.
    let said = reported;
    if (provider !== undefined) {
      said += `: ${ofCap(job, provider)}`;
    }
    return reason ? `${reason}; ${said}` : said;
  };

  /**
   * What a charge far above its estimate says of the cap, asked while its row is written: a cap
   * that cannot be read, such as from a half edited film, counts as none here, so the figure is
   * written all the same. Raising is advised only for a cap the count has reached.
   */
  const ofCap = (job: LiveJob, provider: string): string => {
    const look = `check your ${provider} usage page`;
    try {
      const found = capOf(job.film, provider);
      if (!("cap" in found)) return look;
      const count = total(counted(job)) + (job.spent?.credits ?? 0);
      const all = "all of it counts against the film's cap";
      return `${all}; ${found.cap > count ? look : advice(provider)}`;
    } catch {
      return look;
    }
  };

  /**
   * What the owner can do about a cap that the count has reached; `needed` is what the cap would
   * have to be for the job that asked.
   */
  const advice = (provider: string | undefined, needed?: number) =>
    `check your ${provider} usage page; to go on, raise budget.credits.${provider} in film.json ` +
    (needed === undefined ? "above the count" : `to ${Math.ceil(needed)} or more`);

  /**
   * Writes a job's last record. A journal that refuses it does not fail the job's `done`: the
   * record is owed, its credits still counted, and written once the journal takes it.
   */
  const writeLast = (job: LiveJob, next: Omit<Job, "id" | "kind">): Job => {
    try {
      return write(job, next);
    } catch (e) {
      const { film, provider } = job;
      // Nothing trusts a local job's file without its done row, so the job reads as it is: failed.
      if (next.status === "done" && provider === undefined) {
        return writeLast(job, { status: "failed", reason: messageOf(e) });
      }
      const { record } = job;
      owed.set(job.id, { film, provider, record });
      const credits = creditsOf(provider, record);
      const counted = credits
        ? `${credits} stay counted until it is written`
        : "it is written once the journal takes it";
      log(
        `job ${job.id} (${job.kind}): the journal refused its record (${messageOf(e)}); ${counted}`,
      );
      retryOwed();
      return record;
    }
  };

  const writeOwed = () => {
    for (const [id, { film, record }] of owed) {
      try {
        journal.appendJob(film, record);
        owed.delete(id);
      } catch {
        // Still refused: it stays owed.
      }
    }
  };

  /** A journal that refused the last write that only shows how a job goes; said once. */
  let unshown = false;

  /**
   * Writes what only shows how a job goes. These are written from the queue, timers and a
   * runner's callbacks, where a throw would end the engine and the figures it still owes.
   */
  const show = (job: LiveJob, next: Omit<Job, "id" | "kind">) => {
    try {
      write(job, next);
      unshown = false;
    } catch (e) {
      if (!unshown) {
        log(
          `the journal refused to show how a job goes (${messageOf(e)}): jobs go on, and what ` +
            "it shows may be out of date",
        );
      }
      unshown = true;
    }
  };

  /** Why a row an engine left behind will not go on, and what may have been charged for it. */
  const cutOff = ({ kind, credits, estimated }: Job): string => {
    const stopped = "the engine stopped before this job ended: it will never run";
    // A kind no runner here knows is taken as paid once it has a figure.
    const provider =
      runners.get(kind)?.provider ?? (!runners.has(kind) && credits ? "provider" : undefined);
    if (provider === undefined) return stopped;
    // The estimate is journaled before a paid request is sent: with no figure, none was.
    if (credits === undefined) return `${stopped}, and no paid request was recorded for it`;
    if (credits === 0) return `${stopped}; nothing was charged for it`;
    // What arrived may be in either place: the take's own folder, or the engine's home.
    const look = "look in its folder, and in failed-voice in framevise's home,";
    if (estimated) {
      return (
        `${stopped}. Its request may have been sent and may already be charged (an estimated ` +
        `${credits} credits stay counted): ${look} and check your ${provider} usage page before ` +
        "you ask for it again"
      );
    }
    return (
      `${stopped}. ${credits} credits were charged for it, and what it made may not have been ` +
      `written: ${look} and check your ${provider} usage page before you ask for it again`
    );
  };

  /** The films whose old rows are closed, and those the journal lists as having had a job. */
  const settled = new Set<string>();
  const listed = new Set<string>();

  /** Closes the rows of `film` that no job of this engine stands behind. */
  const settle = (film: string) => {
    if (settled.has(film)) return;
    try {
      for (const row of journal.jobs(film)) {
        if (row.status !== "queued" && row.status !== "running") continue;
        if (live.has(row.id) || owed.has(row.id)) continue;
        const { progress: _, ...rest } = row;
        journal.appendJob(film, { ...rest, status: "failed", reason: cutOff(row) });
      }
      settled.add(film);
    } catch (e) {
      log(`the jobs an earlier engine left could not be closed (${messageOf(e)})`);
    }
  };

  /** Lists `film` for the next engine to start on this journal. */
  const list = (film: string) => {
    if (listed.has(film)) return;
    try {
      // Not a job: a status that nothing takes for a result.
      journal.appendJob(FILMS, { id: film, kind: "film", status: "cancelled" });
      listed.add(film);
    } catch {
      // The job's own row, written next, says what is wrong with the journal.
    }
  };

  const retryOwed = () => {
    if (rewrite || closed || owed.size === 0) return;
    rewrite = setTimeout(() => {
      rewrite = undefined;
      writeOwed();
      retryOwed();
    }, headroom.recheckMs);
  };

  /**
   * Why the film's cap refuses this job, or `undefined` when it fits. A job that spends credits
   * must declare an estimate (ADR 008), and its film a cap. What is left is the cap, minus the
   * credits the journal holds for jobs that are over (done, failed, cancelled, or cut off by an
   * engine that died), minus, for each job still queued or running, the larger of its estimate and
   * what it has been charged.
   */
  const overBudget = (job: LiveJob): string | undefined => {
    const { provider } = job;
    if (provider === undefined) return undefined;
    const needs = job.resources.credits;
    if (needs === undefined) {
      return `budget: ${job.kind} spends ${provider} credits but declared no estimate`;
    }
    let found: Cap;
    try {
      found = capOf(job.film, provider);
    } catch (e) {
      return unreadable(e);
    }
    if (!("cap" in found)) return uncapped(job, needs, found.none);
    const { cap } = found;
    const { over, others } = sameAccount(job);
    let reserved = 0;
    /** What of the count may still turn out lower, once the jobs that are not over end. */
    let pending = 0;
    const ended = [...over];
    for (const { record, resources } of others) {
      const underWay = record.status === "queued" || record.status === "running";
      const held = Math.max(record.credits ?? 0, underWay ? (resources.credits ?? 0) : 0);
      reserved += held;
      if (underWay) pending += held - (record.estimated ? 0 : (record.credits ?? 0));
      else ended.push(record);
    }
    const left = cap - total(over) - reserved;
    if (needs <= left) return undefined;
    const refusal = `budget: needs ${needs} ${provider} credits, ${round(Math.max(0, left))} of ${cap} left`;
    const far = farAmong([...over, ...others.map((j) => j.record)], cap);
    const wait = cap - left - pending + needs <= cap;
    return [
      refusal,
      far,
      ...unsettled(provider, ended, pending, wait),
      !wait && far ? advice(provider, cap - left + needs) : undefined,
    ]
      .filter(Boolean)
      .join("; ");
  };

  /**
   * What a refusal says of the part of the count that is no provider's figure: `ended` holds the
   * jobs that are over, `pending` is what the others count beyond their figures, and `wait` says
   * that without it the refused job would fit.
   */
  const unsettled = (
    provider: string | undefined,
    ended: readonly Job[],
    pending: number,
    wait: boolean,
  ): (string | undefined)[] => {
    const guessed = total(ended.filter((j) => j.estimated));
    const some = pending > 0;
    return [
      some
        ? `${round(pending)} of the count is for jobs still waiting or under way, which may end up ` +
          "costing less"
        : undefined,
      some && wait
        ? "wait for them to end and ask again before you raise the cap: that may be enough"
        : undefined,
      guessed > 0
        ? `${round(guessed)} of the count is only an estimate, for jobs that ended with no figure ` +
          `from ${provider}: they may already be charged, and waiting will not change that`
        : undefined,
    ];
  };

  /**
   * Why the job's request may not be sent after all, or `undefined` when it may: asked right
   * before its first estimate. What counts is what is charged by now, sent requests at their
   * estimate until they answer; a job that has sent nothing yet counts nothing.
   */
  const passedCap = (job: LiveJob, needs: number): string | undefined => {
    const { provider } = job;
    if (provider === undefined) return undefined;
    let found: Cap;
    try {
      found = capOf(job.film, provider);
    } catch (e) {
      return unreadable(e);
    }
    if (!("cap" in found)) return uncapped(job, needs, found.none);
    const { cap } = found;
    const { over, others } = sameAccount(job);
    const records = [...over, ...others.map((j) => j.record)];
    const charged = total(records);
    if (charged + needs <= cap) return undefined;
    const far = farAmong(records, cap);
    const underWay = ({ record }: LiveJob) =>
      record.status === "queued" || record.status === "running";
    const pending = total(
      others
        .filter(underWay)
        .map((j) => j.record)
        .filter((r) => r.estimated),
    );
    const ended = [...over, ...others.filter((j) => !underWay(j)).map((j) => j.record)];
    const wait = pending > 0 && charged - pending + needs <= cap;
    return [
      `budget: ${charged} ${provider} credits are charged or under way, and the film's cap is ` +
        `${cap}: this job needs ${needs}, was not sent and nothing was taken for it`,
      far,
      ...unsettled(provider, ended, pending, wait),
      wait ? undefined : advice(provider, charged + needs),
    ]
      .filter(Boolean)
      .join("; ");
  };

  /**
   * The film's cap for `provider`, or why it has none to spend under. Throws for an answer of the
   * reader that is not caps: typed as a record, and checked all the same.
   */
  const capOf = (film: string, provider: string): Cap => {
    const caps: unknown = options.creditCaps?.(film);
    const promise = typeof (caps as PromiseLike<unknown> | undefined)?.then === "function";
    if (promise) void Promise.resolve(caps).catch(() => {});
    if (promise || typeof caps !== "object" || caps === null || Array.isArray(caps)) {
      let answered = caps === null || caps === undefined ? String(caps) : `a ${typeof caps}`;
      if (Array.isArray(caps)) answered = "a list";
      if (promise) answered = "a promise";
      throw new Error(`the cap reader answered ${answered}, not the film's caps`);
    }
    // Each value is read this once: what is checked is what counts, whatever the answer is made of.
    const found = new Map<string, unknown>(Object.entries(caps));
    for (const [name, value] of found) {
      if (isFigure(value)) continue;
      const said = typeof value === "number" || value === undefined ? String(value) : typeof value;
      throw new Error(`the cap for ${shownKey(name)} is ${said}, not a number of zero or more`);
    }
    const spelled = (name: string) => name.toLowerCase().replace(/[^a-z0-9]/g, "");
    const other = [...found.keys()].find(
      (name) => name !== provider && spelled(name) === spelled(provider),
    );
    const key = `budget.credits.${provider}`;
    const own = found.has(provider);
    if (other !== undefined) {
      const wrong = `budget.credits.${shownKey(other)}`;
      return {
        none: own
          ? `film.json has ${key} and ${wrong}, two spellings of one cap, so nothing is sent: ` +
            `keep only ${key}`
          : `film.json has ${wrong}, which framevise does not read, so nothing is sent: rename it ` +
            `to ${key}`,
      };
    }
    if (!own) {
      const names = [...found.keys()].slice(0, 5).map(shownKey).join(", ");
      const more = found.size > 5 ? ` and ${found.size - 5} more` : "";
      const there = found.size > 0 ? `; under budget.credits it has only ${names}${more}` : "";
      return {
        none:
          `the film has no cap for ${provider}, so nothing is sent: write ` +
          `"budget": {"credits": {"${provider}": <credits>}} in its film.json, <credits> being the ` +
          `most this film may spend in all${there}`,
      };
    }
    const cap = found.get(provider) as number;
    if (cap > 0) return { cap };
    return {
      none:
        `the film's cap for ${provider} is 0, so nothing is sent: to spend, set ${key} in its ` +
        "film.json to the most this film may spend in all",
    };
  };

  /** The refusal of a job with no cap to spend under, with what a cap would already have to hold. */
  const uncapped = (job: LiveJob, needs: number, why: string): string => {
    const records = counted(job);
    const all = total(records);
    const guessed = total(records.filter((j) => j.estimated));
    return [
      `budget: ${why}`,
      `this job needs ${needs} ${job.provider} credits, was not sent and nothing was taken for it`,
      all > 0 ? `${round(all)} credits are already counted for this film` : undefined,
      guessed > 0
        ? `${round(guessed)} of them only an estimate, which may already be charged`
        : undefined,
    ]
      .filter(Boolean)
      .join("; ");
  };

  const unreadable = (e: unknown) =>
    `budget: the film's cap could not be read (${messageOf(e)}): nothing was sent`;

  /** The other jobs on this one's film and account: the records of those over, and those live. */
  const sameAccount = (job: LiveJob): { over: Job[]; others: LiveJob[] } => {
    const { film, provider } = job;
    // An owed record counts beside the journal's row of its job: the higher of the two figures.
    const over = journal
      .jobs(film)
      .filter((j) => !live.has(j.id) && runners.get(j.kind)?.provider === provider)
      .map((j) => {
        const due = owed.get(j.id)?.record;
        return due && (due.credits ?? 0) > (j.credits ?? 0) ? due : j;
      });
    const others = [...live.values()]
      .map((l) => l.job)
      .filter((j) => j !== job && j.film === film && j.provider === provider);
    return { over, others };
  };

  /** The records of the other jobs on this one's film and account, over or live. */
  const counted = (job: LiveJob): Job[] => {
    const { over, others } = sameAccount(job);
    // A job that spends as it is submitted is not yet known as live: its own row is left out.
    return [...over.filter((j) => j.id !== job.id), ...others.map((j) => j.record)];
  };

  const total = (records: readonly Job[]) => records.reduce((sum, j) => sum + (j.credits ?? 0), 0);

  /**
   * What a cap's sentence says of the figure in the count that is out of proportion, if any is: one
   * its record marks far above its estimate, or a provider's figure that alone is more than half
   * the cap, of which only the size is said: a row written before the mark shows no more. The
   * largest of them is named.
   */
  const farAmong = (records: readonly Job[], cap: number): string | undefined => {
    let worst: Job | undefined;
    for (const j of records) {
      const credits = j.credits ?? 0;
      const large = !j.estimated && credits > cap / 2;
      if ((j.farAbove || large) && credits > (worst?.credits ?? 0)) worst = j;
    }
    if (!worst) return undefined;
    const credits = worst.credits ?? 0;
    let than = `most of the film's cap of ${cap}`;
    if (credits > cap) than = `more than the film's whole cap of ${cap}`;
    if (worst.farAbove) than = `more than ${FAR_ABOVE_ESTIMATE} times its estimate`;
    return `${credits} of the count is what job ${worst.id} reported, ${than}`;
  };

  /** What a job that declares more than the whole budget says, from its submit to its end. */
  const oversized = ({ memGb }: Resources): string | undefined =>
    memGb > machine.memBudgetGb
      ? `needs ${memGb} GB of memory and ${round(machine.memBudgetGb)} GB is what framevise may use on this machine, so it runs alone and may be slow`
      : undefined;

  const running = (job: LiveJob, progress?: number): Omit<Job, "id" | "kind"> => {
    const reason = oversized(job.resources);
    return {
      status: "running",
      ...(progress === undefined ? {} : { progress }),
      ...(reason ? { reason } : {}),
    };
  };

  const writeRunning = (job: LiveJob) => write(job, running(job));

  /** Why `t` cannot be admitted beside the running tickets, or `undefined` when it fits. */
  const blockedBy = ({ job: { resources: r } }: Ticket): string | undefined => {
    const running = queue.filter((t) => t.running);
    if (running.some((t) => t.job.resources.exclusive)) return "waiting: an exclusive job runs";
    if (r.exclusive && running.length > 0) return "waiting to run alone (exclusive)";
    const heavy = running.filter((t) => t.job.resources.gpu === "heavy").length;
    if (r.gpu === "heavy" && heavy >= gpuSlots) {
      return `waiting for a GPU slot (${heavy} of ${gpuSlots} in use)`;
    }
    const used = running.reduce((sum, t) => sum + t.job.resources.memGb, 0);
    if (running.length > 0 && used + r.memGb > machine.memBudgetGb) {
      const free = Math.max(0, round(machine.memBudgetGb - used));
      const alone = oversized(r);
      return alone
        ? `${alone}; waiting for the jobs that run to end`
        : `waiting for memory: needs ${r.memGb} GB, ${free} of ${machine.memBudgetGb} GB free`;
    }
    return undefined;
  };

  const paused = async (): Promise<string | undefined> => {
    try {
      return pauseReason(await headroom.read(), headroom);
    } catch {
      // The live reading is a second guard, never the only one: the declarations still hold.
      return undefined;
    }
  };

  /** Shows why a queued job waits; a running job between two processes keeps its record. */
  const note = (job: LiveJob, reason: string | undefined) => {
    if (job.record.status === "queued" && job.record.reason !== reason) {
      show(job, { status: "queued", ...(reason ? { reason } : {}) });
    }
  };

  /** A provider's job that asks for no process: it waits on the network and holds no place. */
  const away = (t: Ticket) => t.job.provider !== undefined && !t.running && !t.admit;

  /** The first ticket that runs no process and holds its place: the head of the queue. */
  const front = () => queue.find((t) => !t.running && !away(t));

  const behindOf = (head: Ticket) => queue.slice(queue.indexOf(head) + 1).filter((t) => !away(t));

  /** Admits `t`, or has what is only held given back first where it is in the way. */
  const admitBeside = async (t: Ticket) => {
    const held = options.idle?.memGb() ?? 0;
    const used = queue.reduce((sum, t) => sum + (t.running ? t.job.resources.memGb : 0), 0);
    const over = used + held + t.job.resources.memGb - machine.memBudgetGb;
    if (held > 0 && over > 0) {
      // All may be another by then: the queue is asked again from its head.
      await options.idle?.free(over, t.job.kind);
    } else {
      const { admit } = t;
      t.admit = undefined;
      t.running = true;
      admit?.(true);
    }
  };

  /**
   * Admits the first light job behind `head`, which has to wait: it takes seconds, and somebody
   * waits for it. One at a time, so that the head is asked again after each: a light job never
   * holds up one that would else fit.
   */
  const passBy = async (head: Ticket): Promise<boolean> => {
    const light = ({ job }: Ticket) => job.resources.gpu === "light";
    if (queue.some((t) => t.running && light(t))) return false;
    const behind = behindOf(head);
    const at = behind.findIndex((t) => t.admit && light(t));
    const next = behind[at];
    if (!next || blockedBy(next)) return false;
    // A head that asks for nothing may be about to end: one that then fits goes first.
    if (!head.admit && behind.slice(0, at).some((t) => t.admit && !blockedBy(t))) return false;
    await admitBeside(next);
    return true;
  };

  /**
   * Admits tickets from the head of the queue, in order, until one does not fit; past that one
   * goes a light job alone.
   */
  const drain = async () => {
    for (;;) {
      const head = front();
      if (!head) return;
      // A job before or between its processes keeps its place: nothing behind it starts until it
      // asks for its next process or ends.
      if (!head.admit) {
        const behind = `waiting behind an earlier ${head.job.kind} job`;
        for (const t of behindOf(head)) note(t.job, behind);
        if (await passBy(head)) continue;
        return;
      }
      let why = blockedBy(head);
      let pausedHead = false;
      if (!why && head.job.resources.gpu === "heavy") {
        why = await paused();
        if (front() !== head || !head.admit) continue;
        pausedHead = why !== undefined;
        if (pausedHead) scheduleRecheck();
        else why = blockedBy(head);
      }
      if (why) {
        note(head.job, why);
        // The queue is FIFO but for light jobs: say why the jobs behind a paused head wait too, and take that
        // reason back once the head waits for something else.
        for (const t of behindOf(head)) {
          if (pausedHead) note(t.job, BEHIND_PAUSED);
          else if (t.job.record.reason === BEHIND_PAUSED)
            note(t.job, "waiting behind earlier jobs");
        }
        if (await passBy(head)) continue;
        return;
      }
      await admitBeside(head);
    }
  };

  let pumping = false;
  let again = false;
  const pump = async () => {
    if (pumping) {
      again = true;
      return;
    }
    pumping = true;
    try {
      do {
        again = false;
        await drain();
      } while (again);
    } finally {
      pumping = false;
    }
  };

  const scheduleRecheck = () => {
    if (recheck || closed) return;
    recheck = setTimeout(() => {
      recheck = undefined;
      void pump();
    }, headroom.recheckMs);
  };

  /**
   * SIGTERM to the process group, then SIGKILL once the grace runs out. A SIGKILL the OS refuses
   * leaves a live process the engine cannot stop, and its slot held until it exits: say so.
   */
  const stop = (job: LiveJob, proc: Proc) => {
    proc.kill("SIGTERM");
    const timer = setTimeout(() => {
      if (proc.kill("SIGKILL") === false) unreachable(job, proc);
    }, killGraceMs);
    void proc.exited.then(() => clearTimeout(timer));
  };

  const unreachable = (job: LiveJob, proc: Proc) => {
    const reason = `stopped, but process ${proc.pid} refused SIGKILL; its slot stays held until it exits`;
    log(`job ${job.id} (${job.kind}): ${reason}`);
    if (job.record.status === "running") show(job, { status: "running", reason });
  };

  /**
   * Gives a cancelled or ended job's ticket back, or, while one of its processes still runs, marks
   * it to go once that process exits, so its slot is never freed early.
   */
  const leave = (job: LiveJob) => {
    const ticket = queue.find((t) => t.job === job);
    if (!ticket) return;
    ticket.leaving = true;
    if (ticket.running) return;
    queue = queue.filter((t) => t !== ticket);
    ticket.admit?.(false);
    void pump();
  };

  const cancel = (job: LiveJob) => {
    if (job.abort.signal.aborted) return;
    job.abort.abort();
    leave(job);
    for (const proc of job.procs) stop(job, proc);
    void pump();
  };

  /** Waits for the job's turn: its ticket, which then runs, or why its turn does not come. */
  const turnOf = async (job: LiveJob): Promise<Ticket | Exit> => {
    if (job.abort.signal.aborted) return CANCELLED;
    // The ticket was taken at submit and goes when the job ends, so a late process finds none. A
    // runner's leftover timer may call this with no catch: answer with an exit, never a rejection.
    const ticket = queue.find((t) => t.job === job);
    if (!ticket || ticket.leaving) {
      if (!job.lateLogged) {
        job.lateLogged = true;
        log(`job ${job.id} (${job.kind}) started a process after it ended; it was not run`);
      }
      return { ...CANCELLED, error: `${job.kind} started a process after the job ended` };
    }
    // The same bug while the job's own process runs or waits: fail the job, never reject.
    if (ticket.running || ticket.admit) {
      job.failure = `${job.kind} started a process while another ran: a job runs one at a time`;
      cancel(job);
      return { ...CANCELLED, error: job.failure };
    }
    const admitted = new Promise<boolean>((resolve) => {
      ticket.admit = resolve;
    });
    void pump();
    if (!(await admitted)) return CANCELLED;
    if (job.record.status === "queued") {
      try {
        writeRunning(job);
      } catch (e) {
        giveBack(job, ticket);
        throw e;
      }
    }
    return ticket;
  };

  const giveBack = (job: LiveJob, ticket: Ticket) => {
    ticket.running = false;
    if (ticket.leaving) leave(job);
    void pump();
  };

  const hold = async <T>(job: LiveJob, work: () => Promise<T>): Promise<T> => {
    const ticket = await turnOf(job);
    if ("code" in ticket) throw new Error(ticket.error ?? "cancelled");
    try {
      return await work();
    } finally {
      giveBack(job, ticket);
    }
  };

  const exec = async (job: LiveJob, argv: readonly string[], runOptions: RunOptions = {}) => {
    const { beforeStart, signal, ...spawnOptions } = runOptions;
    const ticket = await turnOf(job);
    if ("code" in ticket) return ticket;

    let proc: Proc | undefined;
    const halt = () => {
      if (proc) stop(job, proc);
    };
    try {
      try {
        beforeStart?.();
      } catch (e) {
        job.failure = messageOf(e);
        cancel(job);
        return { ...CANCELLED, error: job.failure };
      }
      // The runner's own stop, which may have come while the job waited for its turn.
      if (signal?.aborted) return CANCELLED;
      signal?.addEventListener("abort", halt, { once: true });
      const start = (options: SpawnOptions) => {
        // A hung try before this one has exited: what it left is reaped before the next.
        if (proc) {
          job.procs.delete(proc);
          reap(proc);
        }
        proc = spawn(argv, options);
        job.procs.add(proc);
        if (job.abort.signal.aborted) stop(job, proc);
        return proc;
      };
      return await attended(argv, spawnOptions, start, {
        log: (message) => log(`job ${job.id} (${job.kind}): ${message}`),
        cancelled: () => (job.abort.signal.aborted || signal?.aborted ? CANCELLED : undefined),
      });
    } finally {
      signal?.removeEventListener("abort", halt);
      // Whatever threw, the slot goes back, but never while the process still lives.
      if (proc) {
        await proc.exited;
        job.procs.delete(proc);
        reap(proc);
      }
      giveBack(job, ticket);
    }
  };

  /** The engine reaps what it starts: whatever the process left in its group goes with it. */
  const reap = (proc: Proc) => proc.kill("SIGKILL");

  const run = async (job: LiveJob, runner: Runner, input: unknown): Promise<JobResult> => {
    const end = (next: Omit<Job, "id" | "kind">): JobResult => ({ job: writeLast(job, next) });
    /** The end of a job that was stopped; `said` is what its runner says became of its payment. */
    const stopped = (said?: string) => {
      if (job.failure) return end({ status: "failed", reason: job.failure });
      const unknown =
        job.provider !== undefined && job.spent?.estimated
          ? `cancelled while its request was under way: it may already be charged; check your ${job.provider} usage page before you ask for it again`
          : undefined;
      const reason = said ?? unknown;
      return end({ status: "cancelled", ...(reason ? { reason } : {}) });
    };
    const ctx: RunContext = {
      job: job.id,
      film: job.film,
      signal: job.abort.signal,
      exec: (argv, spawnOptions) => exec(job, argv, spawnOptions),
      hold: (work) => hold(job, work),
      port: async () => {
        const port = await ports.allocate();
        job.ports.add(port);
        return port;
      },
      progress: (fraction) => {
        if (job.record.status !== "running" || job.abort.signal.aborted) return;
        show(job, running(job, Math.min(1, Math.max(0, fraction))));
      },
      spend: (credits, estimated) => {
        const before = { spent: job.spent, record: job.record, why: job.why };
        const first = estimated && !before.spent;
        if (!isFigure(credits)) {
          // What is journaled stays; with nothing journaled yet, nothing may be sent.
          if (!first) return unusable(job, credits);
          job.unsent =
            `budget: the estimate ${job.kind} gave, ${String(credits)}, is not a number of ` +
            "credits: nothing was sent";
          throw new Error(job.unsent);
        }
        if (first) {
          job.unsent = passedCap(job, credits);
          if (job.unsent) throw new Error(job.unsent);
        }
        job.spent = { credits, ...(estimated ? { estimated } : {}) };
        const {
          id,
          kind,
          credits: _,
          estimated: __,
          farAbove: ___,
          reason: ____,
          ...rest
        } = job.record;
        const now = { ...rest, ...(job.why === undefined ? {} : { reason: job.why }) };
        try {
          if (now.status === "queued") writeRunning(job);
          else write(job, now);
        } catch (e) {
          // The first estimate is journaled before anything is sent, and this throw stops the
          // send: nothing is counted. Any other figure may have been taken, and stays.
          if (first) ({ spent: job.spent, record: job.record, why: job.why } = before);
          throw e;
        }
      },
      waiting: (why) => note(job, why),
    };
    try {
      const result = await runner.run(input, ctx);
      const { credits, estimated } = result ?? {};
      // Kept even when a cancel beat it.
      returned(job, credits, estimated);
      if (job.abort.signal.aborted) return stopped();
      if (!result) throw new Error(`${job.kind} returned no result`);
      let made: Pick<Job, "made"> = {};
      try {
        // A copy the journal can always write: a row it cannot would leave the job running.
        if (result.made) made = { made: JSON.parse(JSON.stringify(result.made)) };
      } catch (e) {
        const reason = `the files ${job.kind} made could not be recorded: ${messageOf(e)}`;
        return end({ status: "failed", reason });
      }
      const figure = isFigure(credits) ? { credits } : {};
      // Only a done row carries it, and only a figure that reads.
      const drew = Drew.safeParse(result.drew).data;
      const done = end({ status: "done", progress: 1, ...figure, ...made, ...(drew && { drew }) });
      if (done.job.status !== "done" || result.output === undefined) return done;
      return { ...done, output: result.output };
    } catch (e) {
      if (job.abort.signal.aborted) {
        return stopped(e instanceof PaidError ? e.message : undefined);
      }
      if (job.unsent) return end({ status: "refused", reason: job.unsent });
      return end({ status: "failed", reason: messageOf(e) });
    } finally {
      leave(job);
      for (const port of job.ports) ports.release(port);
    }
  };

  const unusable = (job: LiveJob, credits: unknown) => {
    const { spent } = job;
    let stays = "nothing is counted";
    if (spent) stays = "what is journaled stays";
    if (spent?.estimated) stays = `the estimate of ${spent.credits} credits is what is counted`;
    log(
      `job ${job.id} (${job.kind}) reported a charge that is no number of credits, ` +
        `${String(credits)}; ${stays}`,
    );
  };

  /**
   * Takes the charge a run returns, which never wipes or lowers a journaled figure: only `spend()`
   * reports a lower one. An estimate does not replace a figure the provider gave. A provider's job
   * that names no figure at all counts at its estimate, unless its request was stopped.
   */
  const returned = (job: LiveJob, credits: unknown, estimated: boolean | undefined) => {
    const { spent, provider } = job;
    if (!isFigure(credits)) {
      const estimate = job.resources.credits;
      if (provider !== undefined && !spent && !job.unsent && estimate !== undefined) {
        job.spent = { credits: estimate, estimated: true };
      }
      return unusable(job, credits);
    }
    if (spent) {
      if (credits < spent.credits || (estimated && !spent.estimated)) return;
    } else if (provider === undefined && credits === 0) return;
    job.spent = { credits, ...(estimated ? { estimated } : {}) };
  };

  try {
    for (const { id } of journal.jobs(FILMS)) {
      listed.add(id);
      settle(id);
    }
  } catch (e) {
    log(`the jobs an earlier engine left could not be listed (${messageOf(e)})`);
  }

  return {
    submit(request, submitOptions = {}) {
      if (closed) throw new Error("the scheduler is closed");
      const runner = runners.get(request.kind);
      if (!runner) throw new Error(`no runner for job kind "${request.kind}"`);
      const job: LiveJob = {
        id: randomUUID(),
        film: request.film,
        kind: request.kind,
        resources: runner.resources(request.input),
        provider: runner.provider,
        abort: new AbortController(),
        procs: new Set(),
        ports: new Set(),
        record: { id: "", kind: request.kind, status: "queued" },
        spent: undefined,
        why: undefined,
        lateLogged: false,
        unsent: undefined,
        failure: undefined,
      };
      writeOwed();
      settle(job.film);
      list(job.film);
      const refused = overBudget(job);
      if (refused) {
        const done = Promise.resolve({ job: write(job, { status: "refused", reason: refused }) });
        return { id: job.id, done, cancel: () => {} };
      }
      const warning = oversized(job.resources);
      write(job, { status: "queued", ...(warning ? { reason: warning } : {}) });
      // The job's place is its submit order, whatever its runner awaits before its first process.
      queue.push({ job, admit: undefined, running: false, leaving: false });

      const { signal } = submitOptions;
      const onAbort = () => cancel(job);
      signal?.addEventListener("abort", onAbort, { once: true });
      if (signal?.aborted) cancel(job);
      const done = run(job, runner, request.input).finally(() => {
        signal?.removeEventListener("abort", onAbort);
        live.delete(job.id);
      });
      live.set(job.id, { job, done });
      return { id: job.id, done, cancel: () => cancel(job) };
    },

    async close() {
      closed = true;
      const all = [...live.values()];
      for (const { job } of all) cancel(job);
      await Promise.all(all.map(({ done }) => done));
      clearTimeout(recheck);
      recheck = undefined;
      clearTimeout(rewrite);
      rewrite = undefined;
      writeOwed();
      for (const [id, { provider, record }] of owed) {
        const credits = creditsOf(provider, record);
        const lost = credits ? `: ${credits}` : "";
        log(`job ${id} (${record.kind}): closed with its record not in the journal${lost}`);
      }
    },
  };
}

/** Whether a runner's charge is one the journal can hold and the cap can add up. */
function isFigure(credits: unknown): credits is number {
  return typeof credits === "number" && Number.isFinite(credits) && credits >= 0;
}

/** A record's credits in words; only a provider's are counted, so local work has none to say. */
function creditsOf(provider: string | undefined, { credits }: Job): string | undefined {
  if (provider === undefined || credits === undefined) return undefined;
  return `${credits} ${provider} credits`;
}

/**
 * What was thrown, in words. Anything can be thrown, and a throw here would leave the job's last
 * row, and the figure on it, unwritten.
 */
function messageOf(e: unknown): string {
  try {
    return String(e instanceof Error ? e.message : e);
  } catch {
    return "an error with no message";
  }
}

function round(gb: number): number {
  return Math.round(gb * 10) / 10;
}
