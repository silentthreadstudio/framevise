/**
 * A test's deadline ends the programs it started (DEBT-34 verify r2 N1): under bun a timed-out
 * test abandoned its ffmpeg, which outlived the scratch folder and failed later, unrelated tests.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, describe, test } from "node:test";
import { runtimeSpawn } from "../../src/jobs/proc/index.ts";
import { execSignal, localExec, run, withoutSignal, withSignal } from "../../src/media/exec.ts";
import { abortable, deadline, test as mediaTest } from "../helpers/deadline.ts";
import { gone } from "../jobs/helpers.ts";
import { scratch, video } from "./fixtures.ts";

const tmp = scratch("fv-exec-");
after(tmp.cleanup);

/** An ffmpeg that runs 30 s in real time unless stopped; prints its pid first (`exec` keeps it). */
const LONG = ["sh", "-c", "echo $$; exec ffmpeg -v error -re -f lavfi -i sine=d=30 -f null -"];

/** A runner's test context that is never aborted, as bun's is at a timeout. */
const quiet = () => ({ signal: new AbortController().signal });

/** The pid of the ffmpeg writing `path`, once it has started writing it. */
async function writer(path: string): Promise<number> {
  const until = performance.now() + 10_000;
  while (!existsSync(path)) {
    if (performance.now() > until) throw new Error(`nothing wrote ${path}`);
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  const ps = execFileSync("ps", ["-A", "-o", "pid=,command="], { encoding: "utf8" });
  const line = ps.split("\n").find((l) => l.includes("ffmpeg") && l.includes(path));
  return Number(line?.trim().split(/\s+/)[0] ?? 0);
}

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

describe("the fixtures' ffmpeg", () => {
  test("dies with a test runner that is killed, as a limit, Ctrl-C or a CI cancel kill it", {
    timeout: 30_000,
  }, async () => {
    const out = join(tmp.dir, "killed-runner.wav");
    const script = join(tmp.dir, "runner.mts");
    const fixtures = join(import.meta.dirname, "fixtures.ts");
    writeFileSync(
      script,
      `import { ffmpeg } from ${JSON.stringify(fixtures)};\n` +
        `await ffmpeg(["-re", "-f", "lavfi", "-i", "sine=d=20", ${JSON.stringify(out)}]);\n`,
    );
    // The runner leads its own process group, as a runner under `agentry run --limit` does.
    const runner = runtimeSpawn([process.execPath, script]);
    const pid = await writer(out);
    assert.ok(pid > 0, "the fixture's ffmpeg was not found");
    try {
      runner.kill("SIGKILL");
      await runner.exited;
      assert.ok(await gone(pid, 2_000), `ffmpeg ${pid} outlived its killed runner`);
    } finally {
      if (!(await gone(pid, 0))) process.kill(pid, "SIGKILL");
    }
  });

  test("ends with the test's deadline when it is given no signal", async () => {
    const stop = new AbortController();
    setTimeout(() => stop.abort(new Error("cut short")), 300);
    await assert.rejects(
      withSignal(stop.signal, () =>
        video(join(tmp.dir, "scoped.mp4"), { w: 640, h: 360, fps: 30, frames: 1_000_000 }),
      ),
      /\(stopped, cut short\)/,
    );
  });
});

describe("withSignal", () => {
  test("ends a program localExec starts at any depth inside it, as a check's probe", async () => {
    const stop = new AbortController();
    let pid = 0;
    const deep = async () => {
      await new Promise((resolve) => setTimeout(resolve, 10));
      return localExec(LONG, { onLine: (line) => (pid ||= Number(line)) });
    };
    const running = withSignal(stop.signal, () => deep());
    setTimeout(() => stop.abort(new Error("cut short")), 300);
    const exit = await running;
    assert.equal(exit.error, "stopped, cut short");
    assert.ok(await gone(pid, 1_000), `ffmpeg ${pid} outlived its scope`);
  });

  test("does not end work started withoutSignal inside it, as a cache later tests await", async () => {
    const stop = new AbortController();
    const shared = withSignal(stop.signal, () =>
      withoutSignal(() => localExec(["sh", "-c", "sleep 0.3"])),
    );
    stop.abort(new Error("the test that started it ran out of time"));
    const exit = await shared;
    assert.equal(exit.code, 0);
    assert.equal(exit.error, undefined);
  });

  test("leaves a program started outside it alone", async () => {
    const stop = new AbortController();
    stop.abort();
    withSignal(stop.signal, () => {});
    const exit = await localExec(["sh", "-c", "exit 0"]);
    assert.equal(exit.code, 0);
    assert.equal(execSignal(), undefined);
  });
});

describe("test from the deadline helper", () => {
  mediaTest("runs its body inside its deadline", async (_t, signal) => {
    assert.equal(execSignal(), signal);
    assert.equal(signal.aborted, false);
  });
});

describe("abortable", () => {
  test("without a signal, runs to the end like localExec", async () => {
    const exit = await abortable()(["sh", "-c", "exit 3"]);
    assert.equal(exit.code, 3);
    assert.equal(exit.error, undefined);
  });
});
