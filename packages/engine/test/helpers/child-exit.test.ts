import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { type EventEmitter, once } from "node:events";
import { describe, test } from "node:test";
import { killAndWait } from "./child-exit.ts";

const run = (code: string) => spawn(process.execPath, ["-e", code], { stdio: "ignore" });
const emits = (child: ReturnType<typeof run>, event: string) =>
  once(child as unknown as EventEmitter, event);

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
});
