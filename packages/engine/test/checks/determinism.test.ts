import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { cpSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, describe, test } from "node:test";
import {
  checkDeterminism,
  hyperframesFrames,
  type RenderFrames,
} from "../../src/checks/determinism.ts";
import {
  createScheduler,
  DEFAULT_HYPERFRAMES_VERSION,
  frameFile,
  hyperframesRunner,
} from "../../src/jobs/index.ts";
import { openJournal } from "../../src/journal/index.ts";
import { tempJournal } from "../journal/adapters.ts";
import { scratch } from "../media/fixtures.ts";

const tmp = scratch("fv-determinism-");
after(tmp.cleanup);

/**
 * A fake renderer: frame `f` holds `content(f, run)`, where `run` counts the renders so far and
 * `from` is where this render started.
 */
function fake(content: (f: number, run: number, from: number) => string): RenderFrames {
  let run = 0;
  return async (from, to, folder) => {
    mkdirSync(folder, { recursive: true });
    for (let f = from; f < to; f++)
      writeFileSync(join(folder, frameFile(f)), content(f, run, from));
    run++;
    return folder;
  };
}

describe("checkDeterminism", () => {
  test("passes a composition that renders the same frames every time", async () => {
    const r = await checkDeterminism({
      subjects: [{ subject: "b1 16x9", render: fake((f) => `frame ${f}`), from: 30, to: 90 }],
      dir: tmp.dir,
    });
    assert.deepEqual(r, {
      kind: "determinism",
      ok: true,
      findings: [
        {
          ok: true,
          subject: "b1 16x9",
          message: "frames 30-89 match across two renders and a cold start at 60",
        },
      ],
    });
  });

  test("fails one whose second render differs (Math.random, a clock)", async () => {
    const noisy = fake((f, run) =>
      f >= 40 && f < 43 && run === 1 ? `noise ${Math.random()}` : `${f}`,
    );
    const r = await checkDeterminism({
      subjects: [{ subject: "b2 16x9", render: noisy, from: 30, to: 90 }],
      dir: tmp.dir,
    });
    assert.equal(r.ok, false);
    assert.equal(r.findings[0]?.message, "a second render differs at frames 40-42");
  });

  test("fails one that carries state from frame to frame (a cold start differs)", async () => {
    // Damping: each frame depends on how many frames this render has drawn before it.
    const damped = fake((f, _run, from) => `${f}:${Math.min(f - from, 10)}`);
    const r = await checkDeterminism({
      subjects: [{ subject: "b3 16x9", render: damped, from: 0, to: 60 }],
      dir: tmp.dir,
    });
    assert.equal(r.ok, false);
    assert.equal(r.findings[0]?.message, "a cold start at frame 30 differs at frames 30-39");
  });

  test("clears the frames it rendered", async () => {
    await checkDeterminism({
      subjects: [{ subject: "b1", render: fake((f) => `${f}`), from: 0, to: 4 }],
      dir: tmp.dir,
    });
    assert.equal(existsSync(join(tmp.dir, "0-a")), false);
  });
});

const reachable = await new Promise<boolean>((resolve) =>
  execFile(
    "bunx",
    [`hyperframes@${DEFAULT_HYPERFRAMES_VERSION}`, "--version"],
    { timeout: 120_000 },
    (e, out) => resolve(!e && out.trim() === DEFAULT_HYPERFRAMES_VERSION),
  ),
);

test("renders through the scheduler with the real HyperFrames CLI", {
  timeout: 300_000,
  skip: reachable
    ? false
    : `bunx cannot reach hyperframes@${DEFAULT_HYPERFRAMES_VERSION} (offline?)`,
}, async () => {
  const { path, cleanup } = tempJournal();
  const journal = openJournal(path);
  // The CLI writes its own state into the project, so it renders a copy of the fixture.
  const project = join(tmp.dir, "tiny");
  cpSync(join(import.meta.dirname, "..", "jobs", "fixtures", "tiny"), project, { recursive: true });
  const scheduler = createScheduler({
    journal,
    runners: [hyperframesRunner()],
    machine: { memBudgetGb: 11 },
    headroom: { read: async () => ({ load: 0, freePct: 100 }) },
  });
  try {
    const render = hyperframesFrames(scheduler, {
      film: "tiny",
      project,
      version: DEFAULT_HYPERFRAMES_VERSION,
      fps: 30,
    });
    const r = await checkDeterminism({
      subjects: [{ subject: "tiny 16x9", render, from: 0, to: 6 }],
      dir: join(tmp.dir, "renders"),
    });
    assert.equal(r.findings.length, 1);
    assert.ok(r.ok, r.findings[0]?.message);
  } finally {
    await scheduler.close();
    journal.close();
    cleanup();
  }
});
