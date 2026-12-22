import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { type EventEmitter, once } from "node:events";
import { join } from "node:path";
import { afterEach, describe, test } from "node:test";
import { killAndWait } from "./child-exit.ts";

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
  test("returns only once the child is gone", { timeout: 30_000 }, async () => {
    const child = run("setInterval(() => {}, 1000)");
    await emits(child, "spawn");
    await killAndWait(child);
    assert.equal(present(child.pid), false);
    assert.equal(child.signalCode, "SIGKILL");
  });

  test("returns for a child that had already exited", { timeout: 30_000 }, async () => {
    const child = run("");
    await emits(child, "exit");
    await killAndWait(child);
    assert.equal(child.exitCode, 0);
  });

  test("returns for a child a signal had already ended", { timeout: 30_000 }, async () => {
    const child = run("setInterval(() => {}, 1000)");
    await emits(child, "spawn");
    await killAndWait(child);
    await killAndWait(child);
    assert.equal(child.signalCode, "SIGKILL");
  });

  test("ends a child that was signalled and ignored it", { timeout: 30_000 }, async () => {
    const code =
      'process.on("SIGTERM", () => {}); setInterval(() => {}, 1000); process.stdout.write("up")';
    const child = run(code, "pipe");
    await emits(child.stdout, "data");
    child.kill("SIGTERM");
    await killAndWait(child);
    assert.equal(present(child.pid), false);
    assert.equal(child.signalCode, "SIGKILL");
  });

  test("signals nothing for a child that never started", { timeout: 30_000 }, async () => {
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
