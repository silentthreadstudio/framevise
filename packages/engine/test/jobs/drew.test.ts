/**
 * What a render's job row says of its drawing (`drew`): the frames it drew, not those it had kept,
 * and how long its processes lived by a clock the test turns. The fake CLI with real pixels stands
 * in for HyperFrames; a render "takes" 1000 ms of that clock and a blank check 10.
 */
import assert from "node:assert/strict";
import { cpSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, test } from "node:test";
import {
  createScheduler,
  HYPERFRAMES_KIND,
  type HyperframesInput,
  hyperframesRunner,
  type Runner,
  type Spawn,
} from "../../src/jobs/index.ts";
import { openJournal } from "../../src/journal/index.ts";
import { tempJournal } from "../journal/adapters.ts";
import { jobHistory, SPAWNS } from "./helpers.ts";

const spawn = SPAWNS[0]?.spawn as Spawn;
const FAKE_CLI = join(import.meta.dirname, "fixtures", "painted-hyperframes.ts");
const TINY = join(import.meta.dirname, "fixtures", "tiny");
const OF = { beat: "hook", format: "16x9" as const, picture: "abc" };
/** What a wait for a turn costs on the test's clock; none of it is drawing. */
const WAIT_MS = 1_000_000;

type Input = Partial<Record<keyof HyperframesInput, unknown>>;

function setup() {
  const { path, cleanup } = tempJournal();
  let journal = openJournal(path);
  const dir = mkdtempSync(join(tmpdir(), "fv-drew-"));
  const project = join(dir, "tiny");
  cpSync(TINY, project, { recursive: true });
  let clock = 0;
  const ran = { renders: 0, checks: 0 };
  /** Replaces the process of the render with this number, counted from 1. */
  const instead = new Map<number, string>();
  const spawned: Spawn = (argv, options) => {
    const render = argv.includes("render");
    if (render) ran.renders++;
    else ran.checks++;
    const code = render ? instead.get(ran.renders) : undefined;
    const proc = spawn(code === undefined ? argv : [process.execPath, "-e", code], options);
    return {
      pid: proc.pid,
      kill: (signal) => proc.kill(signal),
      exited: proc.exited.then((exit) => {
        clock += render ? 1000 : 10;
        return exit;
      }),
    };
  };
  let free = () => {};
  const held = new Promise<void>((resolve) => {
    free = resolve;
  });
  /** A job that runs no process, so whatever is queued behind it waits until `free`. */
  const holder: Runner = {
    kind: "holder",
    resources: () => ({ memGb: 1, gpu: "none" }),
    async run() {
      await held;
      return { credits: 0 };
    },
  };
  const scheduler = createScheduler({
    journal,
    runners: [
      hyperframesRunner({ cli: () => [process.execPath, FAKE_CLI], now: () => clock }),
      holder,
    ],
    machine: { memBudgetGb: 11 },
    spawn: spawned,
    // Asked before each process of a heavy job gets its turn.
    headroom: {
      read: async () => {
        clock += WAIT_MS;
        return { load: 0, freePct: 100 };
      },
    },
  });
  const render = (input: Input = {}) =>
    scheduler.submit({
      film: "demo",
      kind: HYPERFRAMES_KIND,
      input: {
        project,
        runners: { hyperframes: "0.10.49" },
        fps: 30,
        from: 0,
        to: 6,
        chunkFrames: 3,
        frames: join(dir, "16x9"),
        of: OF,
        ...input,
      },
    });
  return {
    ran,
    instead,
    scheduler,
    render,
    free: () => free(),
    wait: () => {
      clock += WAIT_MS;
    },
    /** The rows as a new engine reads them. */
    async reopened() {
      await scheduler.close();
      journal.close();
      journal = openJournal(path);
      return journal.jobs("demo");
    },
    /** Every row ever written; the journal is one process's alone, so it is let go first. */
    async history() {
      await scheduler.close();
      journal.close();
      const rows = jobHistory(path, "demo");
      journal = openJournal(path);
      return rows;
    },
    async teardown() {
      await scheduler.close();
      journal.close();
      cleanup();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

/** The clock's time over the processes run so far. */
const took = ({ renders, checks }: { renders: number; checks: number }) =>
  renders * 1000 + checks * 10;

describe("what a render drew", () => {
  test("is its frames and the time of its processes, and survives a restart", async () => {
    const s = setup();
    try {
      const { job } = await s.render().done;
      assert.equal(job.status, "done", job.reason);
      assert.equal(s.ran.renders, 2);
      assert.ok(s.ran.checks > 0);
      assert.deepEqual(job.drew, { frames: 6, ms: took(s.ran), of: OF });
      assert.deepEqual((await s.reopened())[0]?.drew, job.drew);
    } finally {
      await s.teardown();
    }
  });

  test("leaves out the time a job waits in line", async () => {
    const s = setup();
    try {
      const first = s.scheduler.submit({ film: "demo", kind: "holder", input: {} });
      const second = s.render();
      s.wait();
      s.free();
      await first.done;
      assert.equal((await second.done).job.drew?.ms, took(s.ran));
    } finally {
      await s.teardown();
    }
  });

  test("is none when every frame was kept", async () => {
    const s = setup();
    try {
      await s.render().done;
      const { job } = await s.render().done;
      assert.equal(job.status, "done", job.reason);
      assert.equal("drew" in job, false);
    } finally {
      await s.teardown();
    }
  });

  test("counts only the frames drawn when half were kept", async () => {
    const s = setup();
    try {
      await s.render({ to: 3 }).done;
      const before = took(s.ran);
      const { job } = await s.render().done;
      assert.deepEqual(job.drew, { frames: 3, ms: took(s.ran) - before, of: OF });
    } finally {
      await s.teardown();
    }
  });

  test("is in no row of a render that failed, and the next counts only what it drew", async () => {
    const s = setup();
    try {
      s.instead.set(2, "process.exit(1)");
      assert.equal((await s.render().done).job.status, "failed");
      const before = took(s.ran);
      const { job } = await s.render().done;
      assert.deepEqual(job.drew, { frames: 3, ms: took(s.ran) - before, of: OF });
      const rows = (await s.history()).filter((row) => row.drew);
      assert.deepEqual(
        rows.map((row) => [row.id, row.status]),
        [[job.id, "done"]],
      );
    } finally {
      await s.teardown();
    }
  });

  test("is in no row of a render cancelled, or cut off by the engine closing", async () => {
    for (const stop of ["cancel", "close"] as const) {
      const s = setup();
      try {
        s.instead.set(2, "setTimeout(() => {}, 60000)");
        const handle = s.render();
        while (s.ran.renders < 2) await new Promise((r) => setTimeout(r, 10));
        if (stop === "cancel") handle.cancel();
        else await s.scheduler.close();
        assert.equal((await handle.done).job.status, "cancelled");
        assert.deepEqual(
          (await s.history()).filter((row) => row.drew),
          [],
        );
      } finally {
        await s.teardown();
      }
    }
  });

  test("is none for a render that was not told what it draws, or told it wrongly", async () => {
    for (const told of [undefined, { beat: "Not A Slug", format: "16x9", picture: "abc" }]) {
      const s = setup();
      try {
        const { job } = await s.render({ of: told }).done;
        assert.equal(job.status, "done", job.reason);
        assert.equal("drew" in job, false);
      } finally {
        await s.teardown();
      }
    }
  });
});
