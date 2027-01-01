/** `stopEngine` signals the number in a home's lock only when it is that home's own engine. */
import assert from "node:assert/strict";
import { type ChildProcess, spawn } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { enginePaths } from "@framevise/engine/client";
import { framevise, stopEngine, withRig } from "./helpers.ts";

/** Whether the process answers signal 0, which sends nothing. */
const running = (pid: number) => {
  try {
    return process.kill(pid, 0);
  } catch {
    return false;
  }
};

test("stopEngine stops the home's engine and nothing else", { timeout: 60_000 }, () =>
  withRig(async ({ root, home, film }) => {
    const run = await framevise(["status", "--json"], film, home);
    assert.equal(run.code, 0, run.stdout);
    const { pid } = JSON.parse(readFileSync(enginePaths(home).lock, "utf8")) as { pid: number };
    // A home whose lock is stale, its number since taken by another process.
    const other = join(root, "other");
    mkdirSync(other);
    const names = (number: number) =>
      writeFileSync(enginePaths(other).lock, JSON.stringify({ pid: number }));
    let stranger: ChildProcess | undefined;
    try {
      stranger = spawn(process.execPath, ["-e", "setTimeout(() => {}, 120000)"], {
        env: { ...process.env, FRAMEVISE_HOME: other },
        stdio: "ignore",
      });
      names(stranger.pid as number);
      await stopEngine(other);
      names(pid);
      await stopEngine(other);
      // An engine told to stop would leave this command to start another one.
      assert.equal((await framevise(["status", "--json"], film, home)).code, 0);

      assert.equal(stranger.signalCode, null, "a program that is no engine was signalled");
      assert.equal(running(pid), true, "the engine of another home was signalled");
      const lock = JSON.parse(readFileSync(enginePaths(home).lock, "utf8")) as { pid: number };
      assert.equal(lock.pid, pid, "the engine of another home was replaced");

      await stopEngine(home);

      assert.throws(() => readFileSync(enginePaths(home).lock), { code: "ENOENT" });
    } finally {
      stranger?.kill("SIGKILL");
    }
  }),
);
