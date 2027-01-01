/**
 * The helpers seen from outside: a runner of their own, on this runtime, given tests that never
 * settle. A wait ends by its own name, what the test started is stopped, and the runner exits.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe } from "node:test";
import { pathToFileURL } from "node:url";
import { gone } from "../jobs/helpers.ts";
import { killPid } from "./child-exit.ts";
import { inLimits, within } from "./limits.ts";
import { runMs, TEST_MS, test } from "./spawning.ts";

const tmp = mkdtempSync(join(tmpdir(), "fv-limits-"));
after(() => rmSync(tmp, { recursive: true, force: true }));

const url = (path: string) => JSON.stringify(pathToFileURL(join(import.meta.dirname, path)).href);

/** Runs `source` as a test file to the end of its runner, and returns what it printed. */
function runFile(name: string, source: string): string {
  const file = join(tmp, `${name}.test.mts`);
  writeFileSync(file, source);
  // Node runs a test file it is handed directly; bun has a 5 s limit of its own unless told.
  const args = process.versions.bun ? ["test", "--timeout", String(TEST_MS), file] : [file];
  const run = spawnSync(process.execPath, args, {
    cwd: tmp,
    env: { ...process.env, NODE_TEST_CONTEXT: undefined },
    encoding: "utf8",
    timeout: runMs(),
    killSignal: "SIGKILL",
  });
  const out = `${run.stdout}${run.stderr}`;
  assert.equal(run.signal, null, `the runner never exited:\n${out.slice(-2_000)}`);
  return out;
}

describe("a test's inner limits", () => {
  test("end before its own limit, whatever they ask for", async () => {
    await inLimits(20_000, () => {
      assert.ok(within(60_000) <= 15_000, `${within(60_000)}`);
      assert.equal(within(1_000), 1_000);
    });
    assert.ok(within(120_000) <= TEST_MS - 5_000);
  });

  for (const [kind, helper] of [
    ["test", "./spawning.ts"],
    ["media test", "./deadline.ts"],
  ] as const) {
    test(`end a wait for an answer that stays pending, by name, in a ${kind}`, () => {
      const out = runFile(
        `pending-${helper.slice(2, -3)}`,
        `import { settled } from ${url("./spawning.ts")};\n` +
          `import { test } from ${url(helper)};\n` +
          `test("stays pending", { timeout: 6_000 }, async () => {\n` +
          `  await settled(async () => ({ status: "pending", job: "the-stuck-job" }));\n` +
          `});\n` +
          `test("the next one", () => console.log("NEXT RAN"));\n`,
      );
      assert.match(out, /still pending after [\d.]+ s: .*the-stuck-job/);
      assert.match(out, /NEXT RAN/);
    });
  }

  test("leave no engine after a test that runs out of time", async () => {
    const pids = join(tmp, "pids");
    const head =
      `import { spawn } from "node:child_process";\n` +
      `import { writeFileSync, appendFileSync } from "node:fs";\n` +
      `import { enginePaths } from ${url("../../src/client/index.ts")};\n` +
      `import { reach, readLock, withHome } from ${url("../api/helpers.ts")};\n` +
      `import { test } from ${url("./spawning.ts")};\n` +
      `const note = (pid) => appendFileSync(${JSON.stringify(pids)}, pid + "\\n");\n`;
    // A file each: bun may give the end of one test that hangs to the test after it.
    const hangs = runFile(
      "hangs",
      `${head}test("starts an engine and hangs", { timeout: 20_000 }, () =>\n` +
        `  withHome(async ({ home }) => {\n` +
        `    await reach({ home });\n` +
        `    note(readLock(home).pid);\n` +
        `    await new Promise(() => {});\n` +
        `  }));\n`,
    );
    const ignores = runFile(
      "ignores",
      `${head}test("its engine ignores SIGTERM", { timeout: 20_000 }, () =>\n` +
        `  withHome(async ({ home }) => {\n` +
        `    const code = 'process.on("SIGTERM", () => {}); setInterval(() => {}, 1000)';\n` +
        `    const child = spawn(process.execPath, ["-e", code], { stdio: "ignore" });\n` +
        `    child.unref();\n` +
        `    await reach({ home });\n` +
        `    process.kill(readLock(home).pid, "SIGKILL");\n` +
        `    writeFileSync(enginePaths(home).lock, JSON.stringify({ pid: child.pid }));\n` +
        `    note(child.pid);\n` +
        `    await new Promise(() => {});\n` +
        `  }));\n`,
    );
    const left = readFileSync(pids, "utf8").trim().split("\n").map(Number);
    assert.equal(left.length, 2, `${hangs.slice(-2_000)}\n${ignores.slice(-2_000)}`);
    try {
      for (const pid of left) assert.ok(await gone(pid, 1_000), `the engine ${pid} was left`);
    } finally {
      for (const pid of left) await killPid(pid);
    }
  });
});
