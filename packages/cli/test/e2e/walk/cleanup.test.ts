/**
 * The walk's cleanup, without renders: it stops what the walk started and leaves alone a process
 * whose number is in the engine's lock, and one that only names a file of the folder.
 */
import assert from "node:assert/strict";
import { type ChildProcess, spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { cleanUp, MARK, mine } from "./reaper.ts";

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const running = (child: ChildProcess) => child.exitCode === null && child.signalCode === null;

test("the walk's cleanup stops what the walk started and nothing else", {
  timeout: 30_000,
}, async () => {
  const root = mkdtempSync(join(tmpdir(), "fv-film-walk-"));
  const file = join(root, "walk.log");
  writeFileSync(file, "a contributor watches this\n");
  const started: ChildProcess[] = [];
  const start = (command: string, args: string[], env = process.env) => {
    const child = spawn(command, args, { stdio: "ignore", env });
    started.push(child);
    return child;
  };
  try {
    const stranger = start("sleep", ["30"]);
    mkdirSync(join(root, "fv"));
    writeFileSync(join(root, "fv", "engine.lock"), JSON.stringify({ pid: stranger.pid }));
    const watcher = start("tail", ["-f", file]);
    const env = { ...process.env, [MARK]: root };
    const own = start(process.execPath, ["-e", "setTimeout(() => {}, 30000)"], env);
    while (!mine(root).some((p) => p.pid === own.pid)) await pause(50);

    await cleanUp(root);
    await pause(200);

    assert.equal(running(own), false, "the walk's own process is left");
    assert.equal(running(stranger), true, "a process named by a stale lock was signalled");
    assert.equal(running(watcher), true, "a program that only names a file was signalled");
    assert.equal(existsSync(root), false, "the folder is left");
  } finally {
    for (const child of started) child.kill("SIGKILL");
    rmSync(root, { recursive: true, force: true });
  }
});
