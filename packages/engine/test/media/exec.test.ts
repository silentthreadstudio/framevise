/**
 * A test's deadline ends the programs it started (DEBT-34 verify r2 N1): under bun a timed-out
 * test abandoned its ffmpeg, which outlived the scratch folder and failed later, unrelated tests.
 */
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { after, describe, test } from "node:test";
import { run } from "../../src/media/exec.ts";
import { abortable, deadline } from "../helpers/deadline.ts";
import { gone } from "../jobs/helpers.ts";
import { scratch, video } from "./fixtures.ts";

const tmp = scratch("fv-exec-");
after(tmp.cleanup);

/** An ffmpeg that runs 30 s in real time unless stopped; prints its pid first (`exec` keeps it). */
const LONG = ["sh", "-c", "echo $$; exec ffmpeg -v error -re -f lavfi -i sine=d=30 -f null -"];

/** A runner's test context that is never aborted, as bun's is at a timeout. */
const quiet = () => ({ signal: new AbortController().signal });

describe("deadline", () => {
  test("falls before the test's own timeout", async () => {
    const t0 = performance.now();
    const { signal } = deadline(quiet(), 1_500);
    await new Promise((resolve) => signal.addEventListener("abort", resolve, { once: true }));
    assert.ok(performance.now() - t0 < 1_500, "the deadline fell after the test's timeout");
    assert.match(String(signal.reason), /ran out of time: 750 of its 1500 ms/);
  });

  test("follows the runner when it aborts the test, as node does at a timeout", () => {
    const runner = new AbortController();
    const { signal } = deadline(runner, 60_000);
    runner.abort(new Error("test timed out"));
    assert.equal(signal.aborted, true);
  });

  test("kills the running ffmpeg, so none outlives the test", async () => {
    const { exec } = deadline(quiet(), 1_000);
    let pid = 0;
    const exit = await exec(LONG, { onLine: (line) => (pid ||= Number(line)) });
    assert.ok(pid > 0, "ffmpeg never started");
    assert.equal(exit.signal, "SIGKILL");
    assert.ok(await gone(pid, 1_000), `ffmpeg ${pid} outlived its test`);
  });

  test("fails the test's own run with the reason, while the test can still report it", async () => {
    const t0 = performance.now();
    const { exec } = deadline(quiet(), 1_000);
    await assert.rejects(run(exec, LONG), /sh failed \(stopped, the test ran out of time/);
    assert.ok(performance.now() - t0 < 1_000, "the run outlasted the test's timeout");
  });

  test("starts nothing once it has passed, so an abandoned test stops at its next program", async () => {
    const marker = join(tmp.dir, "started");
    const stopped = new AbortController();
    stopped.abort(new Error("gone"));
    const exit = await abortable(stopped.signal)(["sh", "-c", `touch ${marker}`]);
    assert.equal(exit.error, "stopped, gone");
    assert.equal(existsSync(marker), false);
  });

  test("stops a fixture's ffmpeg that takes the signal", async () => {
    const { signal } = deadline(quiet(), 1_000);
    await assert.rejects(
      video(join(tmp.dir, "long.mp4"), { w: 640, h: 360, fps: 30, frames: 1_000_000 }, signal),
      /stopped, the test ran out of time/,
    );
  });
});

describe("abortable", () => {
  test("without a signal, runs to the end like localExec", async () => {
    const exit = await abortable()(["sh", "-c", "exit 3"]);
    assert.equal(exit.code, 3);
    assert.equal(exit.error, undefined);
  });
});
