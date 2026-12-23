/** A stopped scenario says where it was. Bun stands in for Electron. */
import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Limits, runScenario } from "./electron-run.ts";

const folder = mkdtempSync(join(tmpdir(), "fv-run-"));
afterAll(() => rmSync(folder, { recursive: true, force: true }));

function stuck(limits: Limits) {
  const script = join(folder, "stuck.js");
  writeFileSync(script, 'console.log("STEP films make"); setInterval(() => {}, 1000);');
  return runScenario(process.execPath, script, process.env, "stuck", limits);
}

test.each([
  ["its steps stop", { stallMs: 3_000, limitMs: 60_000 }, "no new step for 3 s"],
  ["it reaches its limit", { limitMs: 3_000 }, "not done in 3 s"],
])(
  "a scenario ended when %s names its last step",
  async (_, limits, why) => {
    expect((await stuck(limits)).stopped).toBe(`${why} after "films make"`);
  },
  30_000,
);

test("a scenario ended after this process stood still says so", async () => {
  const run = stuck({ limitMs: 1_000, tickMs: 20, gapMs: 500 });
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1_500);
  expect((await run).stopped).toContain("the test process did not run for");
}, 30_000);
