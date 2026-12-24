/**
 * What the watch of a drawing takes from the real CLI at the pinned version: where it keeps the
 * frames it captures, and how it says a script that never returns. Stand-ins cannot tell when
 * either changes. Run at each HyperFrames upgrade, and look that it ran: it skips itself when bunx
 * cannot reach the CLI or the GPU lock stays busy.
 */
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, describe, type TestContext } from "node:test";
import { DEFAULT_HYPERFRAMES_VERSION } from "@framevise/spec";
import { createScheduler, HYPERFRAMES_KIND, hyperframesRunner } from "../../src/jobs/index.ts";
import { openJournal } from "../../src/journal/index.ts";
import { holdGpu } from "../e2e/hashmap/gpu-lock.ts";
import { test } from "../helpers/deadline.ts";
import { scratch } from "../media/fixtures.ts";
import { IDLE } from "./helpers.ts";

const VERSION = DEFAULT_HYPERFRAMES_VERSION;

const reachable = await new Promise<boolean>((resolve) =>
  execFile("bunx", [`hyperframes@${VERSION}`, "--version"], { timeout: 120_000 }, (e, out) =>
    resolve(!e && out.trim() === VERSION),
  ),
);
const real = {
  timeout: 600_000,
  skip: reachable ? false : "bunx cannot reach the pinned hyperframes (offline?)",
};

const tmp = scratch("fv-drawing-cli-");
after(tmp.cleanup);

/** One second whose frames up to 0.4 s are drawn, and whose script never returns after that. */
const PAGE = `<!doctype html><html><body style="margin:0;background:#123">
<div id="root" data-composition-id="main" data-start="0" data-duration="1" data-width="320" data-height="320" style="width:320px;height:320px;color:#fff">x</div>
<script>
window.addEventListener("hf-seek", (e) => { if (e.detail && e.detail.time > 0.4) for (;;) {} });
window.__timelines = window.__timelines || {};
</script></body></html>`;

describe("the watch of a render by the real CLI", () => {
  // The CLI removes its frames as it gives up, so the frame named was counted while it drew:
  // many looks fit in the time the CLI lets a script run.
  test("counts the captured frames and names a looping page", real, async (t: TestContext) => {
    let release: () => void;
    try {
      release = await holdGpu({ waitMs: 300_000 });
    } catch (e) {
      t.skip(`not rendered: ${(e as Error).message}`);
      return;
    }
    const project = join(tmp.dir, "loop");
    mkdirSync(project);
    writeFileSync(join(project, "index.html"), PAGE);
    const journal = openJournal(join(tmp.dir, "journal.db"));
    const scheduler = createScheduler({
      journal,
      runners: [hyperframesRunner({ scratch: join(tmp.dir, "chunks") })],
      machine: { memBudgetGb: 11 },
      headroom: IDLE,
      log: () => {},
    });
    try {
      const { job } = await scheduler.submit({
        film: "a",
        kind: HYPERFRAMES_KIND,
        input: {
          project,
          runners: { hyperframes: VERSION },
          fps: 30,
          from: 0,
          to: 30,
          frames: join(tmp.dir, "frames"),
          scene: { name: "loop" },
        },
      }).done;
      assert.equal(job.status, "failed");
      assert.match(
        job.reason ?? "",
        /^scene loop stopped at frame 13 \(0\.4 s\): its script ran for \d+ s without an end\. Look for a loop/,
      );
    } finally {
      await scheduler.close();
      journal.close();
      release();
    }
  });
});
