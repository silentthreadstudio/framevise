/** A job whose media program stops answering ends: tried once more, then failed with a sentence. */
import assert from "node:assert/strict";
import { join } from "node:path";
import { after, describe, test } from "node:test";
import { createScheduler, type Runner } from "../../src/jobs/index.ts";
import { openJournal } from "../../src/journal/index.ts";
import { run } from "../../src/media/exec.ts";
import { scratch } from "../media/fixtures.ts";
import {
  HANGS,
  HANGS_ONCE,
  holdLooks,
  noneLeft,
  type StandIn,
  standIn,
} from "../media/stand-ins.ts";
import { IDLE } from "./helpers.ts";

const tmp = scratch("fv-hung-job-");
after(tmp.cleanup);
holdLooks(tmp.dir);

const limit = { timeout: 60_000 };

async function job(s: StandIn, quietMs: number, fn?: (cancel: () => void) => void) {
  const out = join(tmp.dir, `film.mp4`);
  const runner: Runner = {
    kind: "fake.media",
    resources: () => ({ memGb: 1, gpu: "none" }),
    async run(_, ctx) {
      await run((argv, o) => ctx.exec(argv, { ...o, quietMs }), [s.path, "-y", out]);
      return { credits: 0 };
    },
  };
  const journal = openJournal(join(scratchHome(), "journal.db"));
  const logs: string[] = [];
  const scheduler = createScheduler({
    journal,
    runners: [runner],
    machine: { memBudgetGb: 11 },
    headroom: IDLE,
    log: (m) => logs.push(m),
  });
  try {
    const handle = scheduler.submit({ film: "a", kind: "fake.media", input: {} });
    fn?.(() => handle.cancel());
    return { job: (await handle.done).job, logs };
  } finally {
    await scheduler.close();
    journal.close();
  }
}

const homes: (() => void)[] = [];
after(() => {
  for (const clean of homes) clean();
});
function scratchHome(): string {
  const home = scratch("fv-hung-home-");
  homes.push(home.cleanup);
  return home.dir;
}

describe("a job whose ffmpeg hangs", () => {
  test(
    "fails with a sentence for a person, after a second try, and says so in the log",
    limit,
    async () => {
      const s = standIn(tmp.dir, HANGS);
      const { job: ended, logs } = await job(s, 1500);
      assert.equal(ended.status, "failed");
      assert.match(ended.reason ?? "", /^ffmpeg stopped answering twice while making film\.mp4/);
      assert.equal(s.pids().length, 2);
      assert.equal(logs.filter((l) => /stopped answering/.test(l)).length, 2);
      await noneLeft(s);
    },
  );

  test("that hangs only the first time is done", limit, async () => {
    const s = standIn(tmp.dir, HANGS_ONCE);
    const { job: ended } = await job(s, 2000);
    assert.equal(ended.status, "done");
    assert.equal(s.pids().length, 2);
    await noneLeft(s);
  });

  test("that is cancelled ends at once and is not started again", limit, async () => {
    const s = standIn(tmp.dir, HANGS);
    // Cancelled once it has started, and timed from then.
    let cancelled = 0;
    let waiting: ReturnType<typeof setInterval> | undefined;
    const { job: ended } = await job(s, 30_000, (cancel) => {
      waiting = setInterval(() => {
        if (cancelled || s.pids().length === 0) return;
        cancelled = performance.now();
        cancel();
      }, 20);
    });
    clearInterval(waiting);
    assert.equal(ended.status, "cancelled");
    assert.equal(s.pids().length, 1);
    assert.ok(performance.now() - cancelled < 10_000);
    await noneLeft(s);
  });
});
