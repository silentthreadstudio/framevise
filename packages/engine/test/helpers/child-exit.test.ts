import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { type EventEmitter, once } from "node:events";
import { join } from "node:path";
import { afterEach, describe } from "node:test";
import { gone } from "../jobs/helpers.ts";
import { killAndWait, killPid, looping, stopPid } from "./child-exit.ts";
import { test } from "./spawning.ts";

const started: ReturnType<typeof spawn>[] = [];
// A test that fails must not leave its child running: a live one holds the run open.
afterEach(() => {
  for (const child of started.splice(0)) child.kill("SIGKILL");
});

function run(code: string, stdout: "ignore" | "pipe" = "ignore") {
  const child = spawn(process.execPath, ["-e", code], { stdio: ["ignore", stdout, "ignore"] });
  started.push(child);
  return child;
}
const emits = (source: unknown, event: string) => once(source as EventEmitter, event);

/** Whether the system still knows `pid`: an exited child it has not reaped counts too. */
function present(pid: number | undefined): boolean {
  assert.ok(pid);
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

describe("killAndWait", () => {
  test("returns only once the child is gone", async () => {
    const child = run("setInterval(() => {}, 1000)");
    await emits(child, "spawn");
    await killAndWait(child);
    assert.equal(present(child.pid), false);
    assert.equal(child.signalCode, "SIGKILL");
  });

  test("returns for a child that had already exited", async () => {
    const child = run("");
    await emits(child, "exit");
    await killAndWait(child);
    assert.equal(child.exitCode, 0);
  });

  test("returns for a child a signal had already ended", async () => {
    const child = run("setInterval(() => {}, 1000)");
    await emits(child, "spawn");
    await killAndWait(child);
    await killAndWait(child);
    assert.equal(child.signalCode, "SIGKILL");
  });

  test("ends a child that was signalled and ignored it", async () => {
    const code =
      'process.on("SIGTERM", () => {}); setInterval(() => {}, 1000); process.stdout.write("up")';
    const child = run(code, "pipe");
    await emits(child.stdout, "data");
    child.kill("SIGTERM");
    await killAndWait(child);
    assert.equal(present(child.pid), false);
    assert.equal(child.signalCode, "SIGKILL");
  });

  test("signals nothing for a child that never started", async () => {
    const child = spawn(join(import.meta.dirname, "no-such-program"), [], { stdio: "ignore" });
    const failed = emits(child, "error");
    // Recorded, never sent: a kill here would take the test runner's process group with it.
    const signals: unknown[] = [];
    child.kill = (signal) => {
      signals.push(signal);
      return false;
    };
    await killAndWait(child);
    await failed;
    await killAndWait(child);
    assert.deepEqual(signals, []);
  });
});

describe("stopping a program by its pid", () => {
  const idle = "setInterval(() => {}, 1000)";

  for (const [how, code, signal] of [
    ["takes SIGTERM", idle, "SIGTERM"],
    ["ignores SIGTERM", `process.on("SIGTERM", () => {}); ${idle}`, "SIGKILL"],
  ] as const) {
    test(`returns once a program that ${how} is gone`, async () => {
      const child = run(`${code}; process.stdout.write("up")`, "pipe");
      await emits(child.stdout, "data");
      await stopPid(child.pid ?? 0);
      assert.equal(present(child.pid), false);
      assert.equal(child.signalCode, signal);
    });
  }

  test("signals nothing for no pid or its own", async () => {
    const kill = process.kill;
    const signalled: number[] = [];
    process.kill = (pid) => {
      signalled.push(pid);
      return true;
    };
    try {
      for (const pid of [0, -1, 1, process.pid]) {
        await stopPid(pid);
        await killPid(pid);
      }
    } finally {
      process.kill = kill;
    }
    assert.deepEqual(signalled, []);
  });
});

describe("looping", () => {
  test("has run its body when it returns, and ends by itself at its limit", async () => {
    const child = await looping("", "", [], 2_000);
    started.push(child);
    assert.ok(await gone(child.pid ?? 0, 20_000), "the looping program ran on");
    assert.equal(child.signalCode, null);
  });
});
