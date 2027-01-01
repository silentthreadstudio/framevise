/**
 * The scheduler with fake jobs: real processes (`children/sleeper.ts`) on each process adapter,
 * admitted against declared memory, GPU slots and headroom, recorded as they start and exit, with
 * each job's history read back from the journal.
 */
import assert from "node:assert/strict";
import { cpSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, test } from "node:test";
import type { Job, JobRequest } from "@framevise/spec";
import { looksRunner } from "../../src/jobs/film-adds.ts";
import { copyRunner, PUBLISH_KIND } from "../../src/jobs/film-copy.ts";
import {
  createScheduler,
  type Exit,
  hyperframesRunner,
  type Runner,
  type SchedulerOptions,
  type Spawn,
} from "../../src/jobs/index.ts";
import { killGroup } from "../../src/jobs/proc/port.ts";
import { openJournal } from "../../src/journal/index.ts";
import { once, stillClock } from "../helpers/clock.ts";
import { runMs, waitMs } from "../helpers/spawning.ts";
import { tempJournal } from "../journal/adapters.ts";
import {
  alive,
  FAKES,
  type FakeInput,
  fakeRunner,
  gone,
  HELD_MS,
  IDLE,
  jobHistory,
  overlap,
  recording,
  SLEEPER,
  SPAWNS,
} from "./helpers.ts";

const FILM = "demo";
const req = (kind: string, input: FakeInput): JobRequest => ({ film: FILM, kind, input });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** Resolves `"timeout"` when `p` never settles, so a stuck queue fails by name, not by hanging. */
const within = async <T>(p: Promise<T>) => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const never = new Promise<"timeout">((r) => {
    timer = setTimeout(r, runMs(), "timeout");
  });
  return Promise.race([p, never]).finally(() => clearTimeout(timer));
};
/** Waits until `ok()` holds; resolves whether it ever did, so load only slows it. */
const until = async (ok: () => boolean) => {
  const end = performance.now() + waitMs();
  while (!ok()) {
    if (performance.now() > end) return false;
    await sleep(10);
  }
  return true;
};

/** A heavy job that runs the argv its input carries, and fails unless it exits 0. */
const rawHeavy: Runner = {
  kind: "fake.raw",
  resources: () => ({ memGb: 1, gpu: "heavy" }),
  async run(input, ctx) {
    const exit = await ctx.exec(input as string[]);
    if (exit.code !== 0) throw new Error(`exit ${exit.code}: ${exit.error ?? exit.stderr}`);
    return { credits: 0 };
  },
};
const raw = (argv: string[]): JobRequest => ({ film: FILM, kind: "fake.raw", input: argv });

const sleeper = (ms: number, label: string) => [process.execPath, SLEEPER, String(ms), label];

/** A heavy render that takes a port, so it awaits, before its first chunk. */
const portFirst: Runner = {
  kind: "fake.portfirst",
  resources: () => ({ memGb: 1, gpu: "heavy" }),
  async run(input, ctx) {
    const { label, ms, chunks } = input as Required<FakeInput>;
    await ctx.port();
    for (let i = 1; i <= chunks; i++) await ctx.exec(sleeper(ms, `${label}#${i}`));
    return { credits: 0 };
  },
};

/**
 * A buggy heavy job: a timer it leaves behind starts two processes after the job has ended, and
 * never handles a rejection. Each late exit lands in `exits`.
 */
const stray = (exits: Exit[]): Runner => ({
  kind: "fake.stray",
  resources: () => ({ memGb: 1, gpu: "heavy" }),
  async run(_, ctx) {
    await ctx.exec(sleeper(10, "stray#1"));
    setTimeout(() => {
      for (const n of [1, 2]) {
        void ctx.exec(sleeper(10, `stray#late${n}`)).then((exit) => exits.push(exit));
      }
    }, 0);
    return { credits: 0 };
  },
});

/** A scheduler over a fresh journal with 1 GPU slot and an 11 GB budget unless overridden. */
/** A cap no case here reaches: without one a paid job is refused. */
const ROOMY = { "comfy-cloud": 1_000_000 };

function setup(spawn: Spawn, options: Partial<SchedulerOptions> = {}) {
  const { path, cleanup } = tempJournal();
  const journal = openJournal(path);
  const rec = recording(spawn);
  const scheduler = createScheduler({
    journal,
    runners: Object.values(FAKES),
    machine: { memBudgetGb: 11 },
    spawn: rec.spawn,
    headroom: IDLE,
    creditCaps: () => ROOMY,
    ...options,
  });
  const latest = (id: string) => journal.jobs(FILM).find((j) => j.id === id);
  /** Waits until a job's record gives this reason, and returns the record. */
  const given = async (id: string, reason: string) => {
    await until(() => latest(id)?.reason === reason);
    assert.equal(latest(id)?.reason, reason);
    return latest(id);
  };
  return {
    journal,
    rec,
    scheduler,
    latest,
    given,
    /** Closes the scheduler and the journal, then returns the journal's job history. */
    async history() {
      await scheduler.close();
      journal.close();
      return jobHistory(path, FILM);
    },
    async teardown() {
      await scheduler.close();
      journal.close();
      cleanup();
    },
  };
}

for (const { name, spawn } of SPAWNS) {
  describe(`scheduler on ${name}`, () => {
    test("two heavy GPU jobs never overlap with 1 slot", async () => {
      const s = setup(spawn);
      try {
        const jobs = ["a", "b", "c"].map((label) =>
          s.scheduler.submit(req("fake.heavy", { label, ms: 100, chunks: 2 })),
        );
        const results = await Promise.all(jobs.map((j) => j.done));
        assert.deepEqual(
          results.map((r) => r.job.status),
          ["done", "done", "done"],
        );
        assert.equal(s.rec.runs.length, 6);
        for (const [i, a] of s.rec.runs.entries()) {
          for (const b of s.rec.runs.slice(i + 1)) {
            assert.ok(!overlap(a, b), `${a.label} overlapped ${b.label}`);
          }
        }
      } finally {
        await s.teardown();
      }
    });

    test("two jobs whose peaks exceed the memory budget never run at once; the second shows queued", async () => {
      const s = setup(spawn, { machine: { memBudgetGb: 10 } });
      try {
        const first = s.scheduler.submit(req("fake.big", { label: "a", ms: HELD_MS }));
        const second = s.scheduler.submit(req("fake.big", { label: "b", ms: 20 }));
        const waiting = await s.given(second.id, "waiting for memory: needs 6 GB, 4 of 10 GB free");
        assert.equal(waiting?.status, "queued");
        await s.rec.finish("a#1");
        await Promise.all([first.done, second.done]);
        const [a, b] = s.rec.runs;
        assert.ok(a && b && !overlap(a, b), "the two 6 GB jobs overlapped");
      } finally {
        await s.teardown();
      }
    });

    test("a job over the whole budget runs alone, says so before it starts, and none reads less than 0 free", async () => {
      const s = setup(spawn, { machine: { memBudgetGb: 5 } });
      const warning =
        "needs 6 GB of memory and 5 GB is what framevise may use on this machine, so it runs alone and may be slow";
      try {
        const big = s.scheduler.submit(req("fake.big", { label: "a", ms: HELD_MS }));
        const before = s.latest(big.id);
        assert.deepEqual([before?.status, before?.reason], ["queued", warning]);
        await s.rec.started("a#1");
        const running = s.latest(big.id);
        assert.deepEqual([running?.status, running?.reason], ["running", warning]);
        const behind = s.scheduler.submit(req("fake.heavy", { label: "b", ms: 20 }));
        await s.given(behind.id, "waiting for memory: needs 1 GB, 0 of 5 GB free");
        await s.rec.finish("a#1");
        assert.equal((await big.done).job.status, "done");
        await behind.done;
        const [a, b] = s.rec.runs;
        assert.ok(a && b && !overlap(a, b), "a job ran beside the oversized one");
      } finally {
        await s.teardown();
      }
    });

    test("jobs that fit the budget run side by side: a light GPU job beside a heavy one", async () => {
      const s = setup(spawn);
      try {
        const jobs = [
          s.scheduler.submit(req("fake.heavy", { label: "render", ms: HELD_MS })),
          s.scheduler.submit(req("fake.light", { label: "aligner", ms: HELD_MS })),
        ];
        const both = Promise.all([s.rec.ready("render#1"), s.rec.ready("aligner#1")]);
        assert.notEqual(await within(both), "timeout", "the scheduler ran them in turn");
        await Promise.all([s.rec.finish("render#1"), s.rec.finish("aligner#1")]);
        await Promise.all(jobs.map((j) => j.done));
      } finally {
        await s.teardown();
      }
    });

    test("a short job queued behind a stream of render chunks waits until the render finishes", async () => {
      const s = setup(spawn);
      try {
        const render = s.scheduler.submit(
          req("fake.heavy", { label: "render", ms: 60, chunks: 4 }),
        );
        await s.rec.started("render#1");
        const short = s.scheduler.submit(req("fake.heavy", { label: "short", ms: 20 }));
        await Promise.all([render.done, short.done]);
        assert.deepEqual(
          s.rec.runs.map((r) => r.label),
          ["render#1", "render#2", "render#3", "render#4", "short#1"],
        );
      } finally {
        await s.teardown();
      }
    });

    test("two chunked renders on one GPU slot finish in submit order, the first before the second starts", async () => {
      const s = setup(spawn);
      try {
        const first = s.scheduler.submit(req("fake.heavy", { label: "a", ms: 40, chunks: 3 }));
        const second = s.scheduler.submit(req("fake.heavy", { label: "b", ms: 40, chunks: 3 }));
        await Promise.all([first.done, second.done]);
        assert.deepEqual(
          s.rec.runs.map((r) => r.label),
          ["a#1", "a#2", "a#3", "b#1", "b#2", "b#3"],
        );
        const lastOfA = s.rec.runs[2];
        const firstOfB = s.rec.runs[3];
        assert.ok(
          lastOfA?.exit !== undefined && firstOfB && firstOfB.start >= lastOfA.exit,
          "b started before a's last chunk exited",
        );
      } finally {
        await s.teardown();
      }
    });

    test("a job between two processes keeps its place, and cancelling it there lets the queue move on", async () => {
      let resume: () => void = () => {};
      const between = new Promise<void>((r) => {
        resume = r;
      });
      const pausing: Runner = {
        kind: "fake.pausing",
        resources: () => ({ memGb: 1, gpu: "heavy" }),
        async run(_, ctx) {
          await ctx.exec([process.execPath, SLEEPER, "10", "p#1"]);
          await between;
          const exit = await ctx.exec([process.execPath, SLEEPER, "10", "p#2"]);
          if (exit.code !== 0) throw new Error(exit.error ?? "p#2 failed");
          return { credits: 0 };
        },
      };
      const s = setup(spawn, { runners: [pausing, FAKES.heavy] });
      try {
        const paused = s.scheduler.submit({ film: FILM, kind: "fake.pausing", input: {} });
        const next = s.scheduler.submit(req("fake.heavy", { label: "next", ms: 10 }));
        const p1 = await s.rec.started("p#1");
        assert.ok(await until(() => p1.exit !== undefined), "p#1 is still running");
        const reason = "waiting behind an earlier fake.pausing job";
        assert.deepEqual(await s.given(next.id, reason), {
          id: next.id,
          kind: "fake.heavy",
          status: "queued",
          reason,
        });
        paused.cancel();
        resume();
        assert.equal((await paused.done).job.status, "cancelled");
        assert.equal((await next.done).job.status, "done");
        assert.deepEqual(
          s.rec.runs.map((r) => r.label),
          ["p#1", "next#1"],
        );
      } finally {
        resume();
        await s.teardown();
      }
    });

    test("cancelling a chunked render during a chunk stops it there, and the job behind runs", async () => {
      const s = setup(spawn);
      try {
        const render = s.scheduler.submit(
          req("fake.heavy", { label: "render", ms: HELD_MS, chunks: 3 }),
        );
        const next = s.scheduler.submit(req("fake.heavy", { label: "next", ms: 10 }));
        const chunk = await s.rec.ready("render#1");
        render.cancel();
        assert.equal((await render.done).job.status, "cancelled");
        assert.ok(await gone(chunk.pid), "the chunk outlived the cancel");
        assert.equal((await next.done).job.status, "done");
        assert.deepEqual(
          s.rec.runs.map((r) => r.label),
          ["render#1", "next#1"],
        );
      } finally {
        await s.teardown();
      }
    });

    test("a render that awaits before its first chunk keeps its place ahead of a later render", async () => {
      const s = setup(spawn, { runners: [portFirst, FAKES.heavy] });
      try {
        const first = s.scheduler.submit({
          film: FILM,
          kind: "fake.portfirst",
          input: { label: "a", ms: 40, chunks: 2 },
        });
        const second = s.scheduler.submit(req("fake.heavy", { label: "b", ms: 40, chunks: 2 }));
        await Promise.all([first.done, second.done]);
        assert.deepEqual(
          s.rec.runs.map((r) => r.label),
          ["a#1", "a#2", "b#1", "b#2"],
        );
      } finally {
        await s.teardown();
      }
    });

    test("a process started after its job ended never runs, rejects nothing, and is logged once", async () => {
      const exits: Exit[] = [];
      const logged: string[] = [];
      const unhandled: unknown[] = [];
      const onUnhandled = (reason: unknown) => unhandled.push(reason);
      process.on("unhandledRejection", onUnhandled);
      const s = setup(spawn, {
        runners: [stray(exits), FAKES.heavy],
        log: (message) => logged.push(message),
      });
      try {
        const job = s.scheduler.submit({ film: FILM, kind: "fake.stray", input: {} });
        assert.equal((await job.done).job.status, "done");
        assert.ok(await until(() => exits.length === 2), "the late processes never answered");
        const late = {
          code: null,
          signal: null,
          stderr: "",
          error: "fake.stray started a process after the job ended",
        };
        assert.deepEqual(exits, [late, late]);
        assert.deepEqual(logged, [
          `job ${job.id} (fake.stray) started a process after it ended; it was not run`,
        ]);
        const next = s.scheduler.submit(req("fake.heavy", { label: "next", ms: 10 }));
        assert.equal((await next.done).job.status, "done");
        assert.deepEqual(
          s.rec.runs.map((r) => r.label),
          ["stray#1", "next#1"],
        );
        assert.deepEqual(unhandled, []);
      } finally {
        process.off("unhandledRejection", onUnhandled);
        await s.teardown();
      }
    });

    test("a process started while the job's own runs fails the job, rejects nothing, and stops it", async () => {
      const exits: Exit[] = [];
      const unhandled: unknown[] = [];
      const onUnhandled = (reason: unknown) => unhandled.push(reason);
      process.on("unhandledRejection", onUnhandled);
      let ownReady: Promise<unknown> = Promise.resolve();
      // A runner's leftover callback starts a second process, with no catch, once its own runs.
      const overlapping: Runner = {
        kind: "fake.overlap",
        resources: () => ({ memGb: 1, gpu: "heavy" }),
        async run(_, ctx) {
          void ownReady.then(() =>
            ctx.exec(sleeper(10, "overlap#2")).then((exit) => exits.push(exit)),
          );
          await ctx.exec(sleeper(HELD_MS, "overlap#1"));
          return { credits: 0 };
        },
      };
      const s = setup(spawn, { runners: [overlapping] });
      try {
        ownReady = s.rec.ready("overlap#1");
        const job = s.scheduler.submit({ film: FILM, kind: "fake.overlap", input: {} });
        const ended = await within(job.done);
        assert.notEqual(ended, "timeout", "the job's own process was not stopped");
        const reason = "fake.overlap started a process while another ran: a job runs one at a time";
        assert.equal((await job.done).job.status, "failed");
        assert.equal((await job.done).job.reason, reason);
        assert.deepEqual(exits, [{ code: null, signal: null, stderr: "", error: reason }]);
        assert.deepEqual(
          s.rec.runs.map((r) => r.label),
          ["overlap#1"],
        );
        assert.deepEqual(unhandled, []);
      } finally {
        process.off("unhandledRejection", onUnhandled);
        await s.teardown();
      }
    });

    test("a cancel the job's live group refuses never throws, and the held slot is logged and journaled", async () => {
      const realKill = process.kill;
      const logged: string[] = [];
      let onLog: () => void = () => {};
      const firstLog = new Promise<void>((resolve) => {
        onLog = resolve;
      });
      const log = (message: string) => {
        logged.push(message);
        onLog();
      };
      const s = setup(spawn, { killGraceMs: 20, log });
      let pid = 0;
      try {
        const job = s.scheduler.submit(req("fake.heavy", { label: "held", ms: HELD_MS }));
        ({ pid } = await s.rec.ready("held#1"));
        // A live group that refuses every signal (EPERM), as a member that changed identity would.
        process.kill = ((target: number, signal?: string | number) => {
          if (target === -pid) {
            throw Object.assign(new Error("kill EPERM"), { code: "EPERM", syscall: "kill" });
          }
          return realKill.call(process, target, signal);
        }) as typeof process.kill;
        assert.doesNotThrow(() => job.cancel());
        // The SIGKILL after the grace is refused too: that is what gets said.
        assert.notEqual(await within(firstLog), "timeout", "the refused SIGKILL was not logged");
        const reason = `stopped, but process ${pid} refused SIGKILL; its slot stays held until it exits`;
        assert.deepEqual(logged, [`job ${job.id} (fake.heavy): ${reason}`]);
        assert.deepEqual(s.latest(job.id), {
          id: job.id,
          kind: "fake.heavy",
          status: "running",
          reason,
        });
        process.kill = realKill;
        process.kill(-pid, "SIGKILL");
        assert.equal((await job.done).job.status, "cancelled");
      } finally {
        process.kill = realKill;
        if (pid > 0) killGroup(pid, "SIGKILL");
        await s.teardown();
      }
    });

    test("killing the client that submitted a job does not free its slot while the job process lives", async () => {
      const s = setup(spawn, { killGraceMs: 800 });
      try {
        const client = new AbortController();
        const first = s.scheduler.submit(
          req("fake.heavy", { label: "a", ms: HELD_MS, flags: ["ignore-term"] }),
          { signal: client.signal },
        );
        const second = s.scheduler.submit(req("fake.heavy", { label: "b", ms: 20 }));
        const a = await s.rec.ready("a#1");

        // The grace lasts until this clock is moved.
        const time = stillClock();
        try {
          client.abort();
          await once(
            () => a.lines.includes("term"),
            (told) => told,
            "the SIGTERM",
          );
          assert.ok(alive(a.pid), "the job process should outlive SIGTERM here");
          assert.equal(s.latest(second.id)?.status, "queued");
          assert.ok(!s.rec.runs.some((r) => r.label === "b#1"), "b started while a's lived");
          await time.pass(800);
        } finally {
          time.stop();
        }

        const b = await s.rec.started("b#1");
        assert.ok(a.exit !== undefined && b.start >= a.exit, "b started before a's process exited");
        assert.equal((await first.done).job.status, "cancelled");
        assert.equal((await second.done).job.status, "done");
      } finally {
        await s.teardown();
      }
    });

    // A stopped program may trap the signal and exit 0 with no `error`: the job's own signal, not
    // the exit, is what keeps it from being recorded done.
    for (const [reads, checksCode] of [
      ["checks the code", true],
      ["ignores the exit", false],
    ] as const) {
      test(`a cancelled job whose program exits 0 is never done: runner ${reads}`, async () => {
        const trap = "trap 'exit 0' TERM; echo ready; while :; do sleep 0.05; done";
        let seen: Exit | undefined;
        let cancel = () => {};
        const trapping: Runner = {
          ...rawHeavy,
          async run(_, ctx) {
            seen = await ctx.exec(["sh", "-c", trap], {
              onLine: (line) => line === "ready" && cancel(),
            });
            if (checksCode && seen.code !== 0) throw new Error(`exit ${seen.code}`);
            return { credits: 0, output: "finished" };
          },
        };
        const s = setup(spawn, { runners: [trapping] });
        try {
          const handle = s.scheduler.submit(raw([]));
          cancel = handle.cancel;
          const { job, output } = await handle.done;
          assert.deepEqual([seen?.code, seen?.error], [0, undefined]);
          assert.equal(job.status, "cancelled");
          assert.equal(output, undefined);
          assert.ok(!(await s.history()).some((row) => row.status === "done"));
        } finally {
          await s.teardown();
        }
      });
    }

    test("a hyperframes job cancelled as its render exits 0 is never done", async () => {
      const fixtures = join(import.meta.dirname, "fixtures");
      const dir = mkdtempSync(join(tmpdir(), "fv-cancel-"));
      cpSync(join(fixtures, "tiny"), join(dir, "tiny"), { recursive: true });
      let cancel = () => {};
      let rendered: Exit | undefined;
      // The cancel lands once the render has exited, before the runner reads its exit.
      const cancelling: Spawn = (argv, options) => {
        const proc = spawn(argv, options);
        if (!argv.includes("render")) return proc;
        const exited = proc.exited.then((exit) => {
          rendered = exit;
          cancel();
          return exit;
        });
        return { pid: proc.pid, kill: (signal) => proc.kill(signal), exited };
      };
      const painted = join(fixtures, "painted-hyperframes.ts");
      const s = setup(cancelling, {
        runners: [hyperframesRunner({ cli: () => [process.execPath, painted] })],
      });
      try {
        const handle = s.scheduler.submit({
          film: FILM,
          kind: "hyperframes",
          input: {
            project: join(dir, "tiny"),
            runners: { hyperframes: "0.10.49" },
            fps: 30,
            from: 0,
            to: 6,
            frames: join(dir, "out"),
          },
        });
        cancel = handle.cancel;
        const { job, output } = await handle.done;
        assert.deepEqual([rendered?.code, rendered?.error], [0, undefined]);
        assert.equal(job.status, "cancelled");
        assert.equal(output, undefined);
        assert.ok(!(await s.history()).some((row) => row.status === "done"));
      } finally {
        await s.teardown();
        rmSync(dir, { recursive: true, force: true });
      }
    });

    test("the journal shows each job queued, then running, then done, in order", async () => {
      const s = setup(spawn);
      let history: ReturnType<typeof jobHistory> = [];
      try {
        const a = s.scheduler.submit(req("fake.heavy", { label: "a", ms: 150 }));
        const b = s.scheduler.submit(req("fake.heavy", { label: "b", ms: 20 }));
        await Promise.all([a.done, b.done]);
        history = await s.history();
        const of = (id: string) => history.filter((row) => row.id === id);
        const statuses = (id: string) =>
          of(id)
            .map((row) => row.status)
            .filter((status, i, all) => status !== all[i - 1]);
        assert.deepEqual(statuses(a.id), ["queued", "running", "done"]);
        assert.deepEqual(statuses(b.id), ["queued", "running", "done"]);
        assert.ok(
          of(b.id).some((row) => row.status === "queued" && row.reason?.includes("GPU slot")),
          "b never showed why it waited",
        );
        const seq = (id: string, status: string) =>
          of(id).find((row) => row.status === status)?.seq ?? Number.NaN;
        assert.ok(seq(b.id, "queued") < seq(a.id, "running"), "b was queued after a ran");
        assert.ok(seq(b.id, "running") > seq(a.id, "done"), "b ran before a was done");
      } finally {
        await s.teardown();
      }
    });

    test("jobs queued behind a paused heavy job wait, and show why", async () => {
      const s = setup(spawn, {
        headroom: { read: async () => ({ load: 25, freePct: 80 }), recheckMs: 30 },
      });
      try {
        const heavy = s.scheduler.submit(req("fake.heavy", { label: "heavy", ms: 10 }));
        const cpu = s.scheduler.submit(req("fake.big", { label: "cpu", ms: 10 }));
        await s.given(heavy.id, "paused: load 25.0 is above 20");
        const reason = "waiting behind a paused GPU job";
        assert.deepEqual(await s.given(cpu.id, reason), {
          id: cpu.id,
          kind: "fake.big",
          status: "queued",
          reason,
        });
        heavy.cancel();
        assert.notEqual(await within(cpu.done), "timeout", "cpu never ran");
        assert.deepEqual(
          s.rec.runs.map((r) => r.label),
          ["cpu#1"],
        );
      } finally {
        await s.teardown();
      }
    });

    test("the stills with a watermark start while the machine is loaded; the marked film pauses", async () => {
      const adds = { watermark: "moving", corner: "auto", outro: true };
      const looks = fakeRunner("fake.looks", looksRunner().resources({}));
      const marked = fakeRunner("fake.marked", copyRunner(PUBLISH_KIND).resources({ adds }));
      const s = setup(spawn, {
        runners: [looks, marked],
        headroom: { read: async () => ({ load: 25, freePct: 80 }), recheckMs: 30 },
      });
      try {
        const stills = s.scheduler.submit(req("fake.looks", { label: "stills", ms: 10 }));
        const film = s.scheduler.submit(req("fake.marked", { label: "film", ms: 10 }));
        assert.notEqual(await within(stills.done), "timeout", "the stills never ran");
        assert.ok(await until(() => s.latest(film.id)?.reason?.startsWith("paused") === true));
        assert.deepEqual(
          s.rec.runs.map((r) => r.label),
          ["stills#1"],
        );
      } finally {
        await s.teardown();
      }
    });

    test("a job behind a paused head drops the paused reason once the head resumes", async () => {
      let load = 25;
      const s = setup(spawn, {
        headroom: { read: async () => ({ load, freePct: 80 }), recheckMs: 30 },
      });
      try {
        const a = s.scheduler.submit(req("fake.heavy", { label: "a", ms: HELD_MS }));
        const b = s.scheduler.submit(req("fake.heavy", { label: "b", ms: 10 }));
        const c = s.scheduler.submit(req("fake.heavy", { label: "c", ms: 10 }));
        await s.given(c.id, "waiting behind a paused GPU job");
        load = 1;
        await s.given(b.id, "waiting for a GPU slot (1 of 1 in use)");
        await s.given(c.id, "waiting behind earlier jobs");
        await s.rec.finish("a#1");
        await Promise.all([a.done, b.done, c.done]);
      } finally {
        await s.teardown();
      }
    });

    test("heavy jobs pause, not fail, while the machine is loaded; a job queued before them still runs", async () => {
      let reads = 0;
      const s = setup(spawn, {
        headroom: {
          read: async () => ({ load: ++reads <= 2 ? 25 : 1, freePct: 80 }),
          recheckMs: 30,
        },
      });
      let history: ReturnType<typeof jobHistory> = [];
      try {
        const cpu = s.scheduler.submit(req("fake.big", { label: "cpu", ms: 100 }));
        const heavy = s.scheduler.submit(req("fake.heavy", { label: "heavy", ms: 20 }));
        assert.equal((await heavy.done).job.status, "done");
        assert.equal((await cpu.done).job.status, "done");
        history = await s.history();
        assert.ok(
          history.some(
            (row) => row.id === heavy.id && row.reason === "paused: load 25.0 is above 20",
          ),
          "the heavy job never showed it paused for load",
        );
        assert.ok(reads >= 3, `the load was read ${reads} times`);
        assert.deepEqual(
          s.rec.runs.map((r) => r.label),
          ["cpu#1", "heavy#1"],
        );
      } finally {
        await s.teardown();
      }
    });

    test("the engine reaps what a job's process leaves behind", async () => {
      const s = setup(spawn);
      try {
        const job = s.scheduler.submit(
          req("fake.heavy", { label: "g", ms: 50, flags: ["grandchild"] }),
        );
        assert.equal((await job.done).job.status, "done");
        const line = s.rec.runs[0]?.lines.find((l) => l.startsWith("grandchild "));
        const grandchild = Number(line?.split(" ")[1]);
        assert.ok(grandchild > 0, "the sleeper never started its grandchild");
        assert.ok(await gone(grandchild), "the grandchild outlived its job");
      } finally {
        await s.teardown();
      }
    });

    test("a runner's own signal stops its process and starts no more, and the runner ends the job", async () => {
      const stop = new AbortController();
      const exits: Exit[] = [];
      const halting: Runner = {
        ...rawHeavy,
        kind: "fake.halting",
        run: async (_, ctx) => {
          for (const label of ["halted", "after"]) {
            exits.push(await ctx.exec(sleeper(HELD_MS, label), { signal: stop.signal }));
          }
          throw new Error("short of disk");
        },
      };
      const s = setup(spawn, { runners: [halting] });
      try {
        const job = s.scheduler.submit({ film: FILM, kind: "fake.halting", input: {} });
        const { pid } = await s.rec.ready("halted");
        stop.abort();
        const { job: ended } = await job.done;
        assert.deepEqual([ended.status, ended.reason], ["failed", "short of disk"]);
        assert.ok(await gone(pid), "the process outlived the stop");
        assert.equal(exits[1]?.error, "cancelled");
        assert.deepEqual(
          s.rec.runs.map((r) => r.label),
          ["halted"],
        );
      } finally {
        await s.teardown();
      }
    });

    test("a job cancelled as its runner's signal stops it reads as cancelled", async () => {
      const stop = new AbortController();
      const halting: Runner = {
        ...rawHeavy,
        kind: "fake.halting",
        run: async (_, ctx) => {
          await ctx.exec(sleeper(HELD_MS, "both"), { signal: stop.signal });
          throw new Error("short of disk");
        },
      };
      const s = setup(spawn, { runners: [halting] });
      try {
        const job = s.scheduler.submit({ film: FILM, kind: "fake.halting", input: {} });
        await s.rec.ready("both");
        stop.abort();
        job.cancel();
        assert.equal((await job.done).job.status, "cancelled");
      } finally {
        await s.teardown();
      }
    });

    test("close cancels every job and stops its process", async () => {
      const s = setup(spawn);
      try {
        const running = s.scheduler.submit(req("fake.heavy", { label: "long", ms: HELD_MS }));
        const queued = s.scheduler.submit(req("fake.heavy", { label: "next", ms: 20 }));
        const long = await s.rec.ready("long#1");
        await s.scheduler.close();
        assert.ok(await gone(long.pid), "the job process outlived close");
        assert.equal((await running.done).job.status, "cancelled");
        assert.equal((await queued.done).job.status, "cancelled");
        assert.deepEqual(
          s.rec.runs.map((r) => r.label),
          ["long#1"],
        );
        assert.throws(() => s.scheduler.submit(req("fake.heavy", { label: "late", ms: 1 })));
      } finally {
        await s.teardown();
      }
    });

    test("a job cancelled while queued never starts, and the queue moves on", async () => {
      const s = setup(spawn);
      try {
        const a = s.scheduler.submit(req("fake.heavy", { label: "a", ms: 100 }));
        const b = s.scheduler.submit(req("fake.heavy", { label: "b", ms: 20 }));
        const c = s.scheduler.submit(req("fake.heavy", { label: "c", ms: 20 }));
        b.cancel();
        const results = await Promise.all([a.done, b.done, c.done]);
        assert.deepEqual(
          results.map((r) => r.job.status),
          ["done", "cancelled", "done"],
        );
        assert.deepEqual(
          s.rec.runs.map((r) => r.label),
          ["a#1", "c#1"],
        );
      } finally {
        await s.teardown();
      }
    });

    test("a job's record carries the credits its runner reports", async () => {
      const s = setup(spawn);
      try {
        const job = s.scheduler.submit(req("fake.heavy", { label: "a", ms: 1, credits: 7 }));
        assert.equal((await job.done).job.credits, 7);
        assert.equal(s.latest(job.id)?.credits, 7);
      } finally {
        await s.teardown();
      }
    });

    test("a process that cannot start fails its job and gives the GPU slot back", async () => {
      const s = setup(spawn, { runners: [rawHeavy, FAKES.heavy] });
      try {
        const bad = await within(s.scheduler.submit(raw([process.execPath, "a\0b"])).done);
        assert.notEqual(bad, "timeout", "the job whose process cannot start never ended");
        const next = s.scheduler.submit(req("fake.heavy", { label: "next", ms: 10 }));
        const ran = await within(next.done);
        assert.notEqual(ran, "timeout", `the slot leaked: ${JSON.stringify(s.latest(next.id))}`);
      } finally {
        await s.teardown();
      }
    });

    test("a job ends when its process exits, even with a leftover child holding its stdout", async () => {
      const s = setup(spawn, { runners: [rawHeavy] });
      try {
        const job = s.scheduler.submit(raw(["sh", "-c", "sleep 60 & echo leader-done"]));
        const end = await within(job.done);
        assert.notEqual(end, "timeout", "the job (and its slot) waited for the leftover child");
      } finally {
        await s.teardown();
      }
    });

    test("a reap that may not signal the group still gives the GPU slot back", async () => {
      const refusing: Spawn = (argv, options) => {
        const proc = spawn(argv, options);
        return {
          pid: proc.pid,
          exited: proc.exited,
          kill: () => false,
        };
      };
      const s = setup(refusing);
      try {
        await within(s.scheduler.submit(req("fake.heavy", { label: "a", ms: 10 })).done);
        const next = s.scheduler.submit(req("fake.heavy", { label: "b", ms: 10 }));
        const ran = await within(next.done);
        assert.notEqual(ran, "timeout", `the slot leaked: ${JSON.stringify(s.latest(next.id))}`);
      } finally {
        await s.teardown();
      }
    });

    test("a process that fails fails its job with the runner's reason", async () => {
      const failing: Runner = {
        kind: "fake.fail",
        resources: () => ({ memGb: 0, gpu: "none" }),
        async run(_, ctx) {
          const exit = await ctx.exec([process.execPath, "-e", "process.exit(3)"]);
          throw new Error(`exited ${exit.code}`);
        },
      };
      const s = setup(spawn, { runners: [failing] });
      try {
        const { job } = await s.scheduler.submit({ film: FILM, kind: "fake.fail", input: {} }).done;
        assert.equal(job.status, "failed");
        assert.equal(job.reason, "exited 3");
      } finally {
        await s.teardown();
      }
    });
  });
}

describe("scheduler admission", () => {
  test("refuses a kind with no runner and input its runner refuses, writing nothing", async () => {
    const strict: Runner = {
      kind: "fake.strict",
      resources: () => {
        throw new Error("bad input");
      },
      run: async () => ({ credits: 0 }),
    };
    const s = setup(SPAWNS[0]?.spawn as Spawn, { runners: [strict] });
    try {
      assert.throws(
        () => s.scheduler.submit({ film: FILM, kind: "nope", input: {} }),
        /no runner for job kind "nope"/,
      );
      assert.throws(
        () => s.scheduler.submit({ film: FILM, kind: "fake.strict", input: {} }),
        /bad input/,
      );
      assert.deepEqual(s.journal.jobs(FILM), []);
    } finally {
      await s.teardown();
    }
  });

  test("refuses a machine with no memory budget or no GPU slot", () => {
    const { path, cleanup } = tempJournal();
    const journal = openJournal(path);
    try {
      const make = (machine: SchedulerOptions["machine"]) =>
        createScheduler({ journal, runners: [], machine });
      assert.throws(() => make({ memBudgetGb: 0 }), RangeError);
      assert.throws(() => make({ memBudgetGb: 11, gpuSlots: 0 }), RangeError);
    } finally {
      journal.close();
      cleanup();
    }
  });

  test("fails a job that starts a second process while one runs, and frees its place", async () => {
    const twice: Runner = {
      kind: "fake.twice",
      resources: () => ({ memGb: 1, gpu: "heavy" }),
      async run(_, ctx) {
        const argv = [process.execPath, SLEEPER, "50", "t#1"];
        await Promise.all([ctx.exec(argv), ctx.exec(argv)]);
        return { credits: 0 };
      },
    };
    const s = setup(SPAWNS[0]?.spawn as Spawn, { runners: [twice, FAKES.heavy] });
    try {
      const { job } = await s.scheduler.submit({ film: FILM, kind: "fake.twice", input: {} }).done;
      assert.equal(job.status, "failed");
      assert.equal(
        job.reason,
        "fake.twice started a process while another ran: a job runs one at a time",
      );
      const next = s.scheduler.submit(req("fake.heavy", { label: "next", ms: 10 }));
      assert.notEqual(await within(next.done), "timeout", "the place was never freed");
    } finally {
      await s.teardown();
    }
  });

  test("hands a job's output back with its record", async () => {
    const ported: Runner = {
      kind: "fake.port",
      resources: () => ({ memGb: 0, gpu: "none" }),
      run: async (_, ctx) => ({ credits: 0, output: await ctx.port() }),
    };
    const s = setup(SPAWNS[0]?.spawn as Spawn, { runners: [ported] });
    try {
      const result = await s.scheduler.submit({ film: FILM, kind: "fake.port", input: {} }).done;
      assert.equal(result.job.status, "done");
      assert.ok(Number.isInteger(result.output) && (result.output as number) > 0);
    } finally {
      await s.teardown();
    }
  });
});

/** A heavy job that runs `body` and then, unless `body` threw or said stop, one process. */
const before = (body: () => Promise<"stop" | undefined>): Runner => ({
  kind: "fake.before",
  resources: () => ({ memGb: 1, gpu: "heavy" }),
  async run(_, ctx) {
    if ((await body()) !== "stop") await ctx.exec(sleeper(10, "before#1"));
    return { credits: 0 };
  },
});
const BEFORE: JobRequest = { film: FILM, kind: "fake.before", input: {} };

describe("scheduler places", () => {
  const spawn = SPAWNS[0]?.spawn as Spawn;

  test("a job cancelled before its first process never starts one, and gives its place back", async () => {
    let open: () => void = () => {};
    const gate = new Promise<undefined>((r) => {
      open = () => r(undefined);
    });
    const s = setup(spawn, { runners: [before(() => gate), FAKES.heavy] });
    try {
      const job = s.scheduler.submit(BEFORE);
      const next = s.scheduler.submit(req("fake.heavy", { label: "next", ms: 10 }));
      const reason = "waiting behind an earlier fake.before job";
      assert.deepEqual(await s.given(next.id, reason), {
        id: next.id,
        kind: "fake.heavy",
        status: "queued",
        reason,
      });
      job.cancel();
      open();
      assert.equal((await job.done).job.status, "cancelled");
      assert.notEqual(await within(next.done), "timeout", "the place was never freed");
      assert.deepEqual(
        s.rec.runs.map((r) => r.label),
        ["next#1"],
      );
    } finally {
      open();
      await s.teardown();
    }
  });

  test("a job that fails before its first process gives its place back", async () => {
    const failing = before(async () => {
      await sleep(5);
      throw new Error("no input");
    });
    const s = setup(spawn, { runners: [failing, FAKES.heavy] });
    try {
      const job = s.scheduler.submit(BEFORE);
      const next = s.scheduler.submit(req("fake.heavy", { label: "next", ms: 10 }));
      assert.equal((await job.done).job.status, "failed");
      assert.notEqual(await within(next.done), "timeout", "the place was never freed");
    } finally {
      await s.teardown();
    }
  });

  test("a job that ends without starting a process gives its place back", async () => {
    const idle = before(async () => {
      await sleep(5);
      return "stop";
    });
    const s = setup(spawn, { runners: [idle, FAKES.heavy] });
    try {
      const job = s.scheduler.submit(BEFORE);
      const next = s.scheduler.submit(req("fake.heavy", { label: "next", ms: 10 }));
      assert.equal((await job.done).job.status, "done");
      assert.notEqual(await within(next.done), "timeout", "the place was never freed");
    } finally {
      await s.teardown();
    }
  });

  test("a job that returns while its process still waits never starts it, and frees its place", async () => {
    const dangling: Runner = {
      kind: "fake.dangling",
      resources: () => ({ memGb: 1, gpu: "heavy" }),
      async run(_, ctx) {
        void ctx.exec(sleeper(10, "dangling#1"));
        return { credits: 0 };
      },
    };
    const s = setup(spawn, { runners: [dangling, FAKES.heavy] });
    try {
      const busy = s.scheduler.submit(req("fake.heavy", { label: "busy", ms: HELD_MS }));
      await s.rec.started("busy#1");
      const job = s.scheduler.submit({ film: FILM, kind: "fake.dangling", input: {} });
      const next = s.scheduler.submit(req("fake.heavy", { label: "next", ms: 10 }));
      assert.equal((await job.done).job.status, "done");
      await s.rec.finish("busy#1");
      assert.notEqual(await within(next.done), "timeout", "the place was never freed");
      await busy.done;
      assert.deepEqual(
        s.rec.runs.map((r) => r.label),
        ["busy#1", "next#1"],
      );
    } finally {
      await s.teardown();
    }
  });
});

/**
 * A fake cloud job on the comfy-cloud account: it declares `declare` credits as its estimate and
 * reports `credits` as spent.
 */
const cloud: Runner = {
  ...fakeRunner("fake.cloud", { memGb: 0, gpu: "none" }),
  provider: "comfy-cloud",
  resources: (input) => ({
    memGb: 0,
    gpu: "none",
    credits: (input as { declare: number }).declare,
  }),
};
const spend = (label: string, declare: number, credits: number, ms = 20): JobRequest => ({
  film: FILM,
  kind: "fake.cloud",
  input: { label, ms, declare, credits },
});

/** The processes in the order they started. */
const order = (s: ReturnType<typeof setup>) => s.rec.runs.map((r) => r.label);

describe("scheduler light jobs", () => {
  const plain = SPAWNS[0]?.spawn as Spawn;

  test("pass the heavy ones that wait, one at a time", async () => {
    const s = setup(plain);
    try {
      const heavy = ["a", "b"].map((label) =>
        s.scheduler.submit(req("fake.heavy", { label, ms: HELD_MS })),
      );
      await s.rec.started("a#1");
      const light = ["x", "y"].map((label) =>
        s.scheduler.submit(req("fake.light", { label, ms: 50 })),
      );
      const passed = Promise.all(light.map((j) => j.done));
      assert.notEqual(await within(passed), "timeout", "the light ones waited for the heavy one");
      await s.rec.finish("a#1");
      await s.rec.finish("b#1");
      await Promise.all(heavy.map((j) => j.done));
      assert.deepEqual(order(s), ["a#1", "x#1", "y#1", "b#1"]);
      const [, x, y] = s.rec.runs;
      assert.ok(x && y && !overlap(x, y), "two light ones ran at once");
    } finally {
      await s.teardown();
    }
  });

  test("never hold up one that would fit without them", async () => {
    const s = setup(plain, { machine: { memBudgetGb: 8 } });
    try {
      const x = s.scheduler.submit(req("fake.light", { label: "x", ms: 200 }));
      await s.rec.started("x#1");
      const big = s.scheduler.submit(req("fake.big", { label: "big", ms: 20 }));
      const y = s.scheduler.submit(req("fake.light", { label: "y", ms: 20 }));
      await Promise.all([x.done, big.done, y.done]);
      assert.deepEqual(order(s), ["x#1", "big#1", "y#1"]);
    } finally {
      await s.teardown();
    }
  });

  test("run while the heavy ones are paused", async () => {
    const s = setup(plain, {
      headroom: { ...IDLE, read: async () => ({ load: 99, freePct: 90 }) },
    });
    try {
      s.scheduler.submit(req("fake.heavy", { label: "a", ms: 20 }));
      const look = s.scheduler.submit(req("fake.light", { label: "x", ms: 20 }));
      assert.equal((await look.done).job.status, "done");
      assert.deepEqual(order(s), ["x#1"]);
    } finally {
      await s.teardown();
    }
  });
});

describe("scheduler work that starts no program", () => {
  const plain = SPAWNS[0]?.spawn as Spawn;
  /** Holds its turn until it is let go or cancelled. */
  const held = (letGo: Promise<void>, began: () => void): Runner => ({
    kind: "fake.held",
    resources: () => ({ memGb: 1, gpu: "heavy" }),
    async run(_, ctx) {
      const cancelled = new Promise<void>((_, no) => {
        ctx.signal.addEventListener("abort", () => no(new Error("stopped")), { once: true });
      });
      await ctx.hold(() => {
        began();
        return Promise.race([letGo, cancelled]);
      });
      return { credits: 0 };
    },
  });

  test("holds the job's turn, and gives it back when it ends or is cancelled", async () => {
    let letGo = () => {};
    const end = new Promise<void>((done) => {
      letGo = done;
    });
    let began = 0;
    const s = setup(plain, { runners: [held(end, () => began++), FAKES.heavy, FAKES.light] });
    try {
      const ask = () => s.scheduler.submit({ film: FILM, kind: "fake.held", input: {} });
      const first = ask();
      const second = ask();
      const last = s.scheduler.submit(req("fake.heavy", { label: "z", ms: 1 }));
      assert.ok(await until(() => s.latest(first.id)?.status === "running"));
      // A light one passes them, so the queue was looked through again before this is read.
      await s.scheduler.submit(req("fake.light", { label: "x", ms: 1 })).done;
      assert.deepEqual([began, s.latest(second.id)?.status, order(s)], [1, "queued", ["x#1"]]);
      first.cancel();
      assert.equal((await first.done).job.status, "cancelled");
      assert.ok(await until(() => began === 2));
      letGo();
      assert.equal((await second.done).job.status, "done");
      assert.equal((await last.done).job.status, "done");
    } finally {
      await s.teardown();
    }
  });

  test("has memory that is only held given back where a job needs it, and else not", async () => {
    let gb = 4;
    let freed = 0;
    const idle = {
      memGb: () => gb,
      free: async (over: number, kind: string) => {
        assert.deepEqual([over, kind], [2, "fake.big"]);
        await sleep(20);
        assert.equal(s.rec.runs.length, 1);
        [gb, freed] = [0, freed + 1];
      },
    };
    const s = setup(plain, { machine: { memBudgetGb: 8 }, idle });
    try {
      await s.scheduler.submit(req("fake.light", { label: "x", ms: 1 })).done;
      assert.equal(freed, 0);
      await s.scheduler.submit(req("fake.big", { label: "big", ms: 1 })).done;
      assert.equal(freed, 1);
    } finally {
      await s.teardown();
    }
  });
});

describe("scheduler credit caps", () => {
  const caps = (film: string) => (film === FILM ? { "comfy-cloud": 100 } : {});

  test("refuses a job whose estimate passes the film's cap, journaled with its reason, never run", async () => {
    const s = setup(SPAWNS[0]?.spawn as Spawn, { runners: [cloud], creditCaps: caps });
    try {
      const { job } = await s.scheduler.submit(spend("big", 120, 0)).done;
      assert.equal(job.status, "refused");
      assert.equal(job.reason, "budget: needs 120 comfy-cloud credits, 100 of 100 left");
      assert.deepEqual(s.journal.jobs(FILM), [job]);
      assert.deepEqual(s.rec.runs, []);
    } finally {
      await s.teardown();
    }
  });

  test("counts the estimates of queued and running jobs against the cap", async () => {
    const s = setup(SPAWNS[0]?.spawn as Spawn, { runners: [cloud], creditCaps: caps });
    try {
      const running = s.scheduler.submit(spend("a", 60, 60, 200));
      const over = s.scheduler.submit(spend("b", 50, 50));
      const fits = s.scheduler.submit(spend("c", 40, 40));
      assert.match(
        (await over.done).job.reason ?? "",
        /^budget: needs 50 comfy-cloud credits, 40 of 100 left; 60 of the count is for jobs still/,
      );
      assert.equal((await running.done).job.status, "done");
      assert.equal((await fits.done).job.status, "done");
    } finally {
      await s.teardown();
    }
  });

  test("counts a live charge above its estimate at its real size", async () => {
    let answer = () => {};
    const answered = new Promise<void>((done) => {
      answer = done;
    });
    const dear: Runner = {
      ...cloud,
      async run(input, ctx) {
        if ((input as { label: string }).label !== "a") return { credits: 0 };
        ctx.spend(40);
        await answered;
        return { credits: 40 };
      },
    };
    const s = setup(SPAWNS[0]?.spawn as Spawn, { runners: [dear], creditCaps: caps });
    try {
      const first = s.scheduler.submit(spend("a", 25, 0));
      const { job } = await s.scheduler.submit(spend("b", 70, 0)).done;
      assert.equal(job.reason, "budget: needs 70 comfy-cloud credits, 60 of 100 left");
      answer();
      assert.equal((await first.done).job.credits, 40);
    } finally {
      answer();
      await s.teardown();
    }
  });

  test("a progress the journal refuses neither throws nor fails the job", async () => {
    const { path, cleanup } = tempJournal();
    const journal = openJournal(path);
    const disk = { full: false };
    const steady: Runner = {
      ...FAKES.light,
      kind: "fake.steady",
      async run(_, ctx) {
        await ctx.exec(sleeper(1, "a"));
        disk.full = true;
        ctx.progress(0.5);
        disk.full = false;
        return { credits: 0 };
      },
    };
    const logs: string[] = [];
    const scheduler = createScheduler({
      journal: {
        ...journal,
        appendJob: (film, job) => {
          if (disk.full) throw new Error("database or disk is full");
          return journal.appendJob(film, job);
        },
      },
      runners: [steady],
      machine: { memBudgetGb: 11 },
      headroom: IDLE,
      log: (m) => logs.push(m),
    });
    try {
      const { job } = await scheduler.submit(req("fake.steady", { label: "a", ms: 1 })).done;
      assert.equal(job.status, "done", job.reason);
    } finally {
      await scheduler.close();
      journal.close();
      cleanup();
    }
  });

  test("names the runner of local work that reports credits", async () => {
    const odd: Runner = { ...FAKES.light, kind: "fake.odd", run: async () => ({ credits: 5 }) };
    const s = setup(SPAWNS[0]?.spawn as Spawn, { runners: [odd] });
    try {
      const { job } = await s.scheduler.submit(req("fake.odd", { label: "a", ms: 1 })).done;
      assert.match(
        job.reason ?? "",
        /^the fake\.odd runner reported 5 credits, more than 20 times/,
      );
      assert.doesNotMatch(job.reason ?? "", /undefined|budget/);
    } finally {
      await s.teardown();
    }
  });

  test("counts the credits done jobs reported, even past their estimate", async () => {
    const s = setup(SPAWNS[0]?.spawn as Spawn, { runners: [cloud], creditCaps: caps });
    try {
      assert.equal((await s.scheduler.submit(spend("a", 50, 70)).done).job.credits, 70);
      const { job } = await s.scheduler.submit(spend("b", 40, 40)).done;
      assert.equal(job.status, "refused");
      assert.match(
        job.reason ?? "",
        /^budget: needs 40 comfy-cloud credits, 30 of 100 left; 70 of the count is what job \S+ reported, most of the film's cap of 100; .*to 110 or more$/,
      );
      assert.equal((await s.scheduler.submit(spend("c", 30, 30)).done).job.status, "done");
    } finally {
      await s.teardown();
    }
  });

  test("refuses a credit-spending job that declares no estimate, even with credits left", async () => {
    const vague: Runner = { ...cloud, resources: () => ({ memGb: 0, gpu: "none" }) };
    const s = setup(SPAWNS[0]?.spawn as Spawn, { runners: [vague], creditCaps: caps });
    try {
      const { job } = await s.scheduler.submit(spend("a", 0, 40)).done;
      assert.equal(job.status, "refused");
      assert.equal(
        job.reason,
        "budget: fake.cloud spends comfy-cloud credits but declared no estimate",
      );
      assert.deepEqual(s.rec.runs, []);
    } finally {
      await s.teardown();
    }
  });

  test("counts what a journal written before the estimate mark holds, however a job ended", async () => {
    const s = setup(SPAWNS[0]?.spawn as Spawn, { runners: [cloud], creditCaps: caps });
    try {
      s.journal.appendJob(FILM, { id: "old", kind: "fake.cloud", status: "done", credits: 40 });
      s.journal.appendJob(FILM, { id: "cut", kind: "fake.cloud", status: "running", credits: 30 });
      const { job } = await s.scheduler.submit(spend("a", 40, 40)).done;
      assert.equal(job.reason, "budget: needs 40 comfy-cloud credits, 30 of 100 left");
    } finally {
      await s.teardown();
    }
  });

  test("keeps what a run returns when a cancel beats it", async () => {
    let answer = () => {};
    const answered = new Promise<void>((done) => {
      answer = done;
    });
    const late: Runner = {
      ...cloud,
      async run() {
        await answered;
        return { credits: 33 };
      },
    };
    const s = setup(SPAWNS[0]?.spawn as Spawn, { runners: [late], creditCaps: caps });
    try {
      const handle = s.scheduler.submit(spend("a", 40, 0));
      handle.cancel();
      answer();
      const { job } = await handle.done;
      assert.deepEqual([job.status, job.credits], ["cancelled", 33]);
    } finally {
      await s.teardown();
    }
  });

  test("a provider's job keeps its turn once it asks for a process", async () => {
    const wide: Runner = {
      ...cloud,
      resources: () => ({ memGb: 8, gpu: "none", credits: 1 }),
    };
    const small = fakeRunner("fake.small", { memGb: 3, gpu: "none" });
    const s = setup(SPAWNS[0]?.spawn as Spawn, { runners: [wide, FAKES.big, small] });
    try {
      const first = s.scheduler.submit(req("fake.big", { label: "a", ms: 100 }));
      const paid = s.scheduler.submit(spend("p", 1, 1));
      // It would fit beside the first, and must not pass the paid job that waits for memory.
      const last = s.scheduler.submit(req("fake.small", { label: "z", ms: 1 }));
      await Promise.all([first.done, paid.done, last.done]);
      assert.deepEqual(
        s.rec.runs.map((r) => r.label),
        ["a#1", "p#1", "z#1"],
      );
    } finally {
      await s.teardown();
    }
  });

  test("a film with no cap for the provider is refused, and a local job is not", async () => {
    const s = setup(SPAWNS[0]?.spawn as Spawn, {
      runners: [cloud, FAKES.heavy],
      creditCaps: () => ({ elevenlabs: 0 }),
    });
    try {
      const paid = (await s.scheduler.submit(spend("a", 500, 500)).done).job;
      assert.equal(paid.status, "refused");
      assert.match(paid.reason ?? "", /has no cap for comfy-cloud/);
      const local = s.scheduler.submit(req("fake.heavy", { label: "b", ms: 1 }));
      assert.equal((await local.done).job.status, "done");
    } finally {
      await s.teardown();
    }
  });
});

test("a throw right before a program starts fails the job with its sentence and frees the slot", async () => {
  const { path, cleanup } = tempJournal();
  const journal = openJournal(path);
  const rec = recording(SPAWNS[0]?.spawn as Spawn);
  const refusing: Runner = {
    kind: "fake.refusing",
    resources: () => ({ memGb: 1, gpu: "heavy" }),
    async run(_, ctx) {
      // A runner that would carry on: the job still fails.
      await ctx.exec([process.execPath, "-e", "0"], {
        beforeStart: () => {
          throw new Error("remove the link");
        },
      });
      return { credits: 0 };
    },
  };
  const scheduler = createScheduler({
    journal,
    runners: [refusing, FAKES.heavy],
    machine: { memBudgetGb: 11 },
    spawn: rec.spawn,
    headroom: IDLE,
  });
  try {
    const first = scheduler.submit({ film: "a", kind: "fake.refusing", input: {} });
    const next = scheduler.submit({ film: "a", kind: "fake.heavy", input: { label: "n", ms: 1 } });
    const { job } = await first.done;
    assert.equal(job.status, "failed");
    assert.equal(job.reason, "remove the link");
    assert.equal((await next.done).job.status, "done");
    assert.deepEqual(
      rec.runs.map((r) => r.label),
      ["n#1"],
    );
  } finally {
    await scheduler.close();
    journal.close();
    cleanup();
  }
});

describe("a local job whose last row the journal refuses", () => {
  /** A local job reporting 5 credits, its journal refusing the rows `bad` picks. */
  const local = (bad: (job: Job) => boolean) => {
    const { path, cleanup } = tempJournal();
    const journal = openJournal(path);
    const logs: string[] = [];
    const tidy: Runner = {
      ...FAKES.light,
      kind: "fake.tidy",
      run: async () => ({ credits: 5, output: "a file" }),
    };
    const scheduler = createScheduler({
      journal: {
        ...journal,
        appendJob: (film, job) => {
          if (bad(job)) throw new Error("database or disk is full");
          return journal.appendJob(film, job);
        },
      },
      runners: [tidy],
      machine: { memBudgetGb: 11 },
      headroom: IDLE,
      log: (m) => logs.push(m),
    });
    const end = async () => {
      await scheduler.close();
      journal.close();
      cleanup();
    };
    const run = () => scheduler.submit(req("fake.tidy", { label: "a", ms: 1 })).done;
    return { journal, logs, scheduler, run, end };
  };

  test("fails with the reason, as nothing would trust its file", async () => {
    let refusals = 0;
    const s = local((job) => job.status === "done" && refusals++ === 0);
    try {
      const { job, output } = await s.run();
      assert.deepEqual(
        [job.status, job.reason?.split(";")[0]],
        ["failed", "database or disk is full"],
      );
      assert.equal(output, undefined);
      assert.deepEqual(s.journal.jobs(FILM), [job]);
    } finally {
      await s.end();
    }
  });

  test("names no provider's credits, at its end or at close", async () => {
    const s = local((job) => job.status !== "queued");
    try {
      assert.equal((await s.run()).job.status, "failed");
      await s.scheduler.close();
      const said = s.logs.filter((m) => /its record/.test(m));
      assert.equal(said.length, 2, said.join("\n"));
      for (const line of said) assert.doesNotMatch(line, /credits|undefined/);
    } finally {
      await s.end();
    }
  });
});

describe("what may throw between a charge and its row", () => {
  /** A job estimated at 3 that does `body`, over a journal that refuses rows while `full`. */
  const paid = (body: Runner["run"], options: Partial<SchedulerOptions> = {}) => {
    const { path, cleanup } = tempJournal();
    const journal = openJournal(path);
    const disk = { full: false };
    const scheduler = createScheduler({
      journal: {
        ...journal,
        appendJob: (film, job) => {
          if (disk.full) throw new Error("database or disk is full");
          return journal.appendJob(film, job);
        },
      },
      runners: [{ ...cloud, run: body }],
      machine: { memBudgetGb: 11 },
      headroom: { ...IDLE, recheckMs: 10 },
      log: () => {},
      creditCaps: () => ROOMY,
      ...options,
    });
    return {
      disk,
      run: () => scheduler.submit(spend("a", 3, 0)).done,
      kept: () => journal.jobs(FILM)[0]?.credits,
      async end() {
        await scheduler.close();
        journal.close();
        cleanup();
      },
    };
  };

  test("keeps a charge far above its estimate when the film's cap cannot be read", async () => {
    const film = { halfEdited: false };
    let atOnce: number | undefined;
    const s = paid(
      async (_, ctx) => {
        ctx.spend(3, true);
        film.halfEdited = true;
        ctx.spend(9999);
        atOnce = s.kept();
        return { credits: 9999 };
      },
      {
        creditCaps: () => {
          if (film.halfEdited) throw new SyntaxError("film.json is not JSON");
          return { "comfy-cloud": 100 };
        },
      },
    );
    try {
      const { job } = await s.run();
      assert.equal(atOnce, 9999);
      assert.deepEqual([job.status, job.credits, s.kept()], ["done", 9999, 9999]);
      assert.match(job.reason ?? "", /reported 9999 credits.*check your comfy-cloud usage page$/);
    } finally {
      await s.end();
    }
  });

  test("keeps a refused figure when the runner then throws what has no words", async () => {
    for (const thrown of [Object.create(null), Object.assign(new Error(), { message: 7 })]) {
      const s = paid(async (_, ctx) => {
        ctx.spend(3, true);
        s.disk.full = true;
        try {
          ctx.spend(9999);
        } catch {
          // As a voice runner does: what was paid for is still read.
        }
        s.disk.full = false;
        throw thrown;
      });
      try {
        const { job } = await s.run();
        assert.deepEqual([job.status, job.credits, s.kept()], ["failed", 9999, 9999]);
      } finally {
        await s.end();
      }
    }
  });

  test("writes a refused figure on its own when the log throws", async () => {
    const s = paid(
      async () => {
        s.disk.full = true;
        return { credits: 9999 };
      },
      {
        log: () => {
          throw new Error("the log is closed");
        },
      },
    );
    // The queued row is written before the runner runs, so only the figure is refused.
    try {
      const { job } = await s.run();
      assert.deepEqual([job.status, job.credits], ["done", 9999]);
      s.disk.full = false;
      assert.ok(await until(() => s.kept() === 9999), `the journal holds ${s.kept()}`);
    } finally {
      s.disk.full = false;
      await s.end();
    }
  });
});

/** A scheduler over `runner` alone, its job estimated at what `declare` says. */
const paying = (body: Runner["run"], options: Partial<SchedulerOptions> = {}) => {
  const s = setup(SPAWNS[0]?.spawn as Spawn, { runners: [{ ...cloud, run: body }], ...options });
  const run = (declare = 40) => s.scheduler.submit(spend("a", declare, 0));
  return { ...s, run };
};

describe("scheduler what a runner returns", () => {
  const unusable = [undefined, Number.NaN, Number.POSITIVE_INFINITY, -1, "12", null];

  test("never wipes or lowers a figure already journaled", async () => {
    for (const returned of [...unusable, 0, 11]) {
      const s = paying(async (_, ctx) => {
        ctx.spend(40, true);
        ctx.spend(12);
        return { credits: returned as number };
      });
      try {
        const { job } = await s.run().done;
        assert.deepEqual(
          [job.status, job.credits, job.estimated, s.latest(job.id)?.credits],
          ["done", 12, undefined, 12],
          `returned ${String(returned)}`,
        );
      } finally {
        await s.teardown();
      }
    }
  });

  test("keeps the journaled estimate and its mark over an unusable or lower figure", async () => {
    for (const returned of [undefined, Number.NaN, 0]) {
      const s = paying(async (_, ctx) => {
        ctx.spend(40, true);
        return { credits: returned as number };
      });
      try {
        const { job } = await s.run().done;
        assert.deepEqual([job.credits, job.estimated], [40, true], String(returned));
      } finally {
        await s.teardown();
      }
    }
  });

  test("lets spend() report a refund or a real lower charge after an estimate", async () => {
    for (const real of [0, 7]) {
      // The estimate handed back afterwards does not hide what the provider said.
      for (const after of [{ credits: real }, { credits: 40, estimated: true }]) {
        const s = paying(async (_, ctx) => {
          ctx.spend(40, true);
          ctx.spend(real);
          return after;
        });
        try {
          const { job } = await s.run().done;
          assert.deepEqual([job.credits, job.estimated], [real, undefined]);
        } finally {
          await s.teardown();
        }
      }
    }
  });

  test("keeps each figure of two takes that end at the same moment", async () => {
    let answer = () => {};
    const answered = new Promise<void>((done) => {
      answer = done;
    });
    let sent = 0;
    const s = paying(async (input, ctx) => {
      const { credits } = input as { credits: number };
      ctx.spend(40, true);
      sent++;
      await answered;
      ctx.spend(credits);
      return { credits };
    });
    try {
      const jobs = [5, 31].map((credits) => s.scheduler.submit(spend("a", 40, credits)));
      assert.ok(await until(() => sent === 2));
      answer();
      await Promise.all(jobs.map((j) => j.done));
      assert.deepEqual(
        jobs.map((j) => s.latest(j.id)?.credits),
        [5, 31],
      );
    } finally {
      answer();
      await s.teardown();
    }
  });

  test("keeps the journaled figure over one spend() cannot use", async () => {
    for (const bad of unusable) {
      const s = paying(async (_, ctx) => {
        ctx.spend(40, true);
        ctx.spend(bad as number);
        throw new Error("broke off");
      });
      try {
        const { job } = await s.run().done;
        assert.deepEqual([job.status, job.credits], ["failed", 40], String(bad));
      } finally {
        await s.teardown();
      }
    }
  });

  test("sends nothing on a first estimate that is no number of credits, and says so", async () => {
    for (const bad of unusable) {
      let sent = false;
      const s = paying(async (_, ctx) => {
        ctx.spend(bad as number, true);
        sent = true;
        return { credits: 1 };
      });
      try {
        const { job } = await s.run().done;
        assert.equal(sent, false, String(bad));
        assert.equal(job.status, "refused");
        assert.match(job.reason ?? "", /not a number of credits.*nothing was sent/);
        assert.equal(job.credits, undefined);
      } finally {
        await s.teardown();
      }
    }
  });

  test("fails a job whose made files cannot be written, keeping its charge", async () => {
    const cycle: Record<string, unknown> = {};
    cycle.self = cycle;
    for (const made of [[{ path: 1n }], [cycle], () => {}]) {
      const s = paying(async (_, ctx) => {
        ctx.spend(40, true);
        return { credits: 40, made: made as never };
      });
      try {
        const { job } = await s.run().done;
        assert.equal(job.status, "failed");
        assert.match(job.reason ?? "", /made could not be recorded/);
        assert.deepEqual(s.latest(job.id), job);
        assert.equal(job.credits, 40);
      } finally {
        await s.teardown();
      }
    }
  });
});

describe("scheduler a cap that cannot be read", () => {
  const unreadable = () => {
    throw new SyntaxError("film.json is not JSON");
  };
  const said =
    /^budget: the film's cap could not be read \(film\.json is not JSON\).*nothing was sent/;

  test("refuses at submit, says so, and runs nothing", async () => {
    let ran = false;
    const s = paying(
      async () => {
        ran = true;
        return { credits: 0 };
      },
      { creditCaps: unreadable },
    );
    try {
      const { job } = await s.run().done;
      assert.equal(job.status, "refused");
      assert.match(job.reason ?? "", said);
      assert.equal(ran, false);
      assert.deepEqual(s.journal.jobs(FILM), [job]);
    } finally {
      await s.teardown();
    }
  });

  test("sends nothing when it stops being readable before the request", async () => {
    let reads = 0;
    let sent = false;
    const s = paying(
      async (_, ctx) => {
        ctx.spend(40, true);
        sent = true;
        return { credits: 40 };
      },
      {
        creditCaps: () => (reads++ === 0 ? { "comfy-cloud": 100 } : unreadable()),
      },
    );
    try {
      const { job } = await s.run().done;
      assert.equal(sent, false);
      assert.equal(job.status, "refused");
      assert.match(job.reason ?? "", said);
      assert.equal(job.credits, undefined);
    } finally {
      await s.teardown();
    }
  });
});

describe("scheduler a charge far above its estimate", () => {
  const caps = () => ({ "comfy-cloud": 100 });
  const next = async (s: ReturnType<typeof paying>) => (await s.run(101).done).job;

  test("is a field of the record, and the reason and the cap read it", async () => {
    const s = paying(
      async (_, ctx) => {
        ctx.spend(2, true);
        ctx.spend(41);
        return { credits: 41 };
      },
      { creditCaps: caps },
    );
    try {
      const { job } = await s.run(2).done;
      assert.equal(job.farAbove, true);
      assert.equal(job.reason?.split("more than 20 times").length, 2, job.reason);
      assert.ok((await next(s)).reason?.includes(`41 of the count is what job ${job.id}`));
    } finally {
      await s.teardown();
    }
  });

  test("says the last figure once, not the one before it", async () => {
    const s = paying(async (_, ctx) => {
      ctx.spend(2, true);
      ctx.spend(900);
      ctx.spend(50);
      return { credits: 50 };
    });
    try {
      const { job } = await s.run(2).done;
      assert.match(job.reason ?? "", /^comfy-cloud reported 50 credits, more than/);
      assert.doesNotMatch(job.reason ?? "", /900/);
    } finally {
      await s.teardown();
    }
  });

  test("is not read from the words of a reason, in a new row or an old one", async () => {
    const words = "kept in /films/more than 20 times/take";
    const s = paying(
      async (_, ctx) => {
        ctx.spend(2, true);
        ctx.spend(9999);
        throw new Error(words);
      },
      { creditCaps: () => ({ "comfy-cloud": 20000 }) },
    );
    try {
      const { job } = await s.run(2).done;
      assert.match(job.reason ?? "", /reported 9999 credits/);
      assert.equal(job.farAbove, true);
    } finally {
      await s.teardown();
    }
    const old = paying(async () => ({ credits: 0 }), { creditCaps: caps });
    try {
      const row = { id: "old", kind: "fake.cloud", status: "failed", reason: words } as const;
      old.journal.appendJob(FILM, { ...row, credits: 40 });
      const refused = await next(old);
      assert.equal(refused.reason, "budget: needs 101 comfy-cloud credits, 60 of 100 left");
    } finally {
      await old.teardown();
    }
  });

  test("explains an old row whose figure alone is more than the whole cap", async () => {
    const s = paying(async () => ({ credits: 0 }), { creditCaps: caps });
    try {
      s.journal.appendJob(FILM, { id: "old", kind: "fake.cloud", status: "done", credits: 9999 });
      const refused = await next(s);
      assert.match(
        refused.reason ?? "",
        /; 9999 of the count is what job old reported, more than the film's whole cap of 100; check your comfy-cloud usage page/,
      );
    } finally {
      await s.teardown();
    }
  });

  test("names the larger of a marked figure and one above the whole cap", async () => {
    const s = paying(async () => ({ credits: 0 }), { creditCaps: caps });
    try {
      const row = { kind: "fake.cloud", status: "done" } as const;
      s.journal.appendJob(FILM, { ...row, id: "small", credits: 50, farAbove: true });
      s.journal.appendJob(FILM, { ...row, id: "old", credits: 9999 });
      assert.match((await next(s)).reason ?? "", /9999 of the count is what job old reported/);
    } finally {
      await s.teardown();
    }
  });
});

describe("scheduler an old row below the cap", () => {
  const refusal = async (cap: number, rows: Partial<Job>[], need = 40) => {
    const s = paying(async () => ({ credits: 0 }), {
      creditCaps: () => ({ "comfy-cloud": cap }),
    });
    try {
      rows.forEach((row, i) => {
        const base = { id: `old${i}`, kind: "fake.cloud", status: "done" } as const;
        s.journal.appendJob(FILM, { ...base, ...row });
      });
      return (await s.run(need).done).job.reason ?? "";
    } finally {
      await s.teardown();
    }
  };

  test("is named by its size when it is most of the cap", async () => {
    for (const [cap, charged] of [
      [1000, 990],
      [20000, 19990],
    ] as const) {
      const said = await refusal(cap, [{ credits: charged }]);
      assert.ok(
        said.includes(
          `; ${charged} of the count is what job old0 reported, most of the film's cap of ${cap}; `,
        ),
        said,
      );
      assert.doesNotMatch(said, /times|estimate/);
      assert.ok(said.endsWith(`in film.json to ${charged + 40} or more`), said);
    }
  });

  test("is not named when it is half the cap or less, or only an estimate", async () => {
    assert.doesNotMatch(await refusal(100, [{ credits: 50 }, { credits: 40 }]), /of the count/);
    const running = { status: "running", credits: 90, estimated: true } as const;
    assert.doesNotMatch(await refusal(100, [running]), /of the count is what job/);
  });
});

describe("scheduler the cap a refusal asks for", () => {
  test("is the number it needs to be, not only above the count", async () => {
    const s = paying(
      async (_, ctx) => {
        ctx.spend(25, true);
        return { credits: 25 };
      },
      { creditCaps: () => ({ "comfy-cloud": 60 }) },
    );
    try {
      s.journal.appendJob(FILM, { id: "old", kind: "fake.cloud", status: "done", credits: 50 });
      const { job } = await s.run(25).done;
      assert.match(
        job.reason ?? "",
        /raise budget\.credits\.comfy-cloud in film\.json to 75 or more$/,
      );
    } finally {
      await s.teardown();
    }
  });
});

describe("scheduler a paid runner and its cap", () => {
  test("is not made without a cap reader", () => {
    const { path, cleanup } = tempJournal();
    const journal = openJournal(path);
    try {
      assert.throws(
        () => createScheduler({ journal, runners: [cloud], machine: { memBudgetGb: 11 } }),
        /fake\.cloud spends comfy-cloud credits.*creditCaps/,
      );
    } finally {
      journal.close();
      cleanup();
    }
  });

  test("sends nothing when the reader answers no caps at all, and says so", async () => {
    const answers: [string, () => unknown][] = [
      ["undefined", () => undefined],
      ["null", () => null],
      ["a promise", async () => ({ "comfy-cloud": 100 })],
      [
        "a promise",
        async () => {
          throw new Error("no film");
        },
      ],
    ];
    for (const [named, answer] of answers) {
      let ran = false;
      const s = paying(
        async () => {
          ran = true;
          return { credits: 0 };
        },
        { creditCaps: answer as never },
      );
      try {
        const { job } = await s.run().done;
        assert.equal(job.status, "refused", named);
        assert.ok(job.reason?.includes(`the cap reader answered ${named}`), job.reason);
        assert.match(job.reason ?? "", /nothing was sent$/);
        assert.equal(ran, false);
      } finally {
        await s.teardown();
      }
    }
  });
});

describe("scheduler a faulty runner's answer", () => {
  test("of nothing fails the job in plain words, keeping what it was charged", async () => {
    for (const answer of [undefined, null]) {
      const s = paying(async (_, ctx) => {
        ctx.spend(40, true);
        ctx.spend(12);
        return answer as never;
      });
      try {
        const { job } = await s.run().done;
        assert.deepEqual(
          [job.status, job.reason, job.credits],
          ["failed", "fake.cloud returned no result", 12],
        );
      } finally {
        await s.teardown();
      }
    }
  });

  test("with no usable figure from a paid one keeps its estimate in the count", async () => {
    for (const answer of [undefined, {}, { credits: Number.NaN }]) {
      const s = paying(async () => answer as never, {
        creditCaps: () => ({ "comfy-cloud": 60 }),
      });
      try {
        const { job } = await s.run().done;
        assert.deepEqual([job.credits, job.estimated], [40, true], JSON.stringify(answer));
        assert.equal((await s.run().done).job.status, "refused");
      } finally {
        await s.teardown();
      }
    }
  });

  test("after a refused estimate counts nothing", async () => {
    const s = paying(
      async (_, ctx) => {
        await sleep(5);
        try {
          ctx.spend(40, true);
        } catch {}
        return { credits: Number.NaN };
      },
      { creditCaps: () => ({ "comfy-cloud": 100 }) },
    );
    try {
      s.journal.appendJob(FILM, { id: "old", kind: "fake.cloud", status: "done", credits: 50 });
      const first = s.scheduler.submit(spend("a", 30, 0));
      s.journal.appendJob(FILM, { id: "more", kind: "fake.cloud", status: "done", credits: 40 });
      assert.equal((await first.done).job.credits, undefined);
    } finally {
      await s.teardown();
    }
  });
});
