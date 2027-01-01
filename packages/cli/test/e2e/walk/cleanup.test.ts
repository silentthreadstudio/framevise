/**
 * The walk's cleanup, without renders: it stops what the walk started, a process that has only its
 * temp folder in the walk's too, and leaves alone a process whose number is in the engine's lock,
 * one that only names a file of the folder, and one of a neighbour folder.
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
  timeout: 60_000,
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
    const stranger = start("sleep", ["120"]);
    mkdirSync(join(root, "fv"));
    writeFileSync(join(root, "fv", "engine.lock"), JSON.stringify({ pid: stranger.pid }));
    const watcher = start("tail", ["-f", file]);
    const { [MARK]: _, ...plain } = process.env;
    const idle = (env: NodeJS.ProcessEnv) =>
      start(process.execPath, ["-e", "setTimeout(() => {}, 120000)"], env);
    const marked = idle({ ...plain, [MARK]: root });
    // As Chrome is started: no mark, only a temp folder inside the walk's, by either spelling.
    const browser = idle({ ...plain, TMPDIR: join(root, "tmp") });
    const spelled = root.startsWith("/private/") ? root.slice(8) : `/private${root}`;
    const other = idle({ ...plain, TMPDIR: `${spelled}/tmp` });
    // A neighbour folder whose name starts like the walk's.
    const neighbour = idle({ ...plain, TMPDIR: `${root}-next/tmp` });
    const own = [marked, browser, other];
    const seen = () => mine(root).map((p) => p.pid);
    const deadline = Date.now() + 50_000;
    while (!own.every((child) => seen().includes(child.pid as number))) {
      assert.ok(Date.now() < deadline, "not every process of the walk is seen");
      await pause(50);
    }

    await cleanUp(root);
    // Their ends are heard last of all it did; a process of the walk that is left holds this up.
    while (own.some(running)) {
      assert.ok(Date.now() < deadline, "a process of the walk is left");
      await pause(50);
    }

    assert.equal(running(neighbour), true, "a process of a neighbour folder was signalled");
    assert.equal(running(stranger), true, "a process named by a stale lock was signalled");
    assert.equal(running(watcher), true, "a program that only names a file was signalled");
    assert.equal(existsSync(root), false, "the folder is left");
  } finally {
    for (const child of started) child.kill("SIGKILL");
    rmSync(root, { recursive: true, force: true });
  }
});
