/**
 * A test's deadline ends the programs it started: under bun a timed-out test abandoned its ffmpeg,
 * which outlived the scratch folder and failed later, unrelated tests.
 */
import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import type { EventEmitter } from "node:events";
import {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from "node:fs";
import { platform, tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { after, describe } from "node:test";
import { pathToFileURL } from "node:url";
import { runtimeSpawn } from "../../src/jobs/proc/index.ts";
import {
  execSignal,
  localExec,
  run,
  WATCHED,
  withoutSignal,
  withSignal,
} from "../../src/media/exec.ts";
import { synthesize, wav } from "../../src/media/synth.ts";
import { gone, killAndWait, killPid } from "../helpers/child-exit.ts";
import { once, stillClock } from "../helpers/clock.ts";
import { abortable, deadline, MARGIN_MS, test as mediaTest } from "../helpers/deadline.ts";
import { decode } from "../helpers/decode.ts";
import { runMs, TEST_MS, test, until, waitMs } from "../helpers/spawning.ts";
import { ffmpeg, scratch, video } from "./fixtures.ts";

const tmp = scratch("fv-exec-");
after(tmp.cleanup);

/**
 * An ffmpeg that runs 120 s in real time unless stopped, longer than a test may take: what waits for
 * its end fails. Prints its pid first (`exec` keeps it).
 */
const LONG = ["sh", "-c", "echo $$; exec ffmpeg -v error -re -f lavfi -i sine=d=120 -f null -"];

/** How long a stopped program has to be gone: far under the 120 s it would run on. */
const DIES_MS = 30_000;

/** A runner's test context that is never aborted, as bun's is at a timeout. */
const quiet = () => ({ signal: new AbortController().signal });

/** The pid of the ffmpeg writing `path`, once it has started writing it. */
async function writer(path: string): Promise<number> {
  await until(() => existsSync(path), `${path} written`);
  const ps = execFileSync("ps", ["-A", "-o", "pid=,command="], { encoding: "utf8" });
  const line = ps.split("\n").find((l) => l.includes("ffmpeg") && l.includes(path));
  return Number(line?.trim().split(/\s+/)[0] ?? 0);
}

/** Blocks until the process whose pid is in `pidFile` has exited, reaped or not. */
function awaitExitSync(pidFile: string): void {
  const pause = new Int32Array(new SharedArrayBuffer(4));
  const late = performance.now() + waitMs();
  while (performance.now() < late) {
    const pid = existsSync(pidFile) ? Number(readFileSync(pidFile, "utf8")) : 0;
    if (pid > 0) {
      const ps = spawnSync("ps", ["-o", "stat=", "-p", String(pid)], { encoding: "utf8" });
      if (ps.status !== 0 || ps.stdout.trim().startsWith("Z")) return;
    }
    Atomics.wait(pause, 0, 0, 20);
  }
  throw new Error(`the program of ${pidFile} never exited`);
}

describe("deadline", () => {
  test("falls before the test's own timeout", async () => {
    const time = stillClock();
    try {
      const { signal } = deadline(quiet(), 6_000);
      await time.pass(2_980);
      assert.equal(signal.aborted, false);
      await time.pass(20);
      assert.equal(signal.aborted, true);
      assert.match(String(signal.reason), /ran out of time: 3000 of its 6000 ms/);
    } finally {
      time.stop();
    }
  });

  test("follows the runner when it aborts the test, as node does at a timeout", () => {
    const runner = new AbortController();
    const { signal } = deadline(runner, 60_000);
    runner.abort(new Error("test timed out"));
    assert.equal(signal.aborted, true);
  });

  test("kills the running ffmpeg, so none outlives the test", async () => {
    const time = stillClock();
    let pid = 0;
    const { exec } = deadline(quiet(), 6_000);
    const running = exec(LONG, { onLine: (line) => (pid ||= Number(line)) });
    try {
      await once(
        () => pid,
        (now) => now > 0,
        "ffmpeg started",
      );
      await time.pass(3_000);
    } finally {
      time.stop();
    }
    const exit = await running;
    assert.equal(exit.signal, "SIGKILL");
    assert.ok(await gone(pid, DIES_MS), `ffmpeg ${pid} outlived its test`);
  });

  test("fails the test's own run with the reason, while the test can still report it", async () => {
    const time = stillClock();
    const from = Date.now();
    try {
      const { exec, signal } = deadline(quiet(), 8_000);
      const fell = new Promise<number>((resolve) => {
        signal.addEventListener("abort", () => resolve(Date.now() - from), { once: true });
      });
      await assert.rejects(
        time.until(run(exec, LONG)),
        /sh failed \(stopped, the test ran out of time/,
      );
      assert.ok((await fell) < 8_000, "the run outlasted the test's timeout");
    } finally {
      time.stop();
    }
  });

  test("starts nothing once it has passed, so an abandoned test stops at its next program", async () => {
    const marker = join(tmp.dir, "started");
    const stopped = new AbortController();
    stopped.abort(new Error("gone"));
    const exit = await abortable(stopped.signal)(["sh", "-c", `touch ${marker}`]);
    assert.equal(exit.error, "stopped, gone");
    assert.equal(existsSync(marker), false);
  });

  test("keeps its clock for a timeout of 2^31-1 ms, the longest setTimeout keeps", () => {
    const runner = quiet();
    const real = globalThis.setTimeout;
    let ring = () => {};
    let delay = 0;
    // Its clock would ring in 24 days: it is caught here and rung by hand.
    globalThis.setTimeout = ((fn: () => void, ms: number) => {
      ring = fn;
      delay = ms;
      return { unref: () => {} };
    }) as unknown as typeof setTimeout;
    let signal: AbortSignal;
    try {
      ({ signal } = deadline(runner, 2 ** 31 - 1));
    } finally {
      globalThis.setTimeout = real;
    }
    assert.equal(delay, 2 ** 31 - 1 - MARGIN_MS);
    assert.equal(signal.aborted, false);
    ring();
    assert.match(
      String(signal.reason),
      new RegExp(`ran out of time: ${delay} of its 2147483647 ms`),
    );
  });

  // setTimeout turns Infinity, NaN and a delay above 2^31-1 ms into 1 ms: the clock would abort at
  // once.
  for (const timeout of [
    Number.POSITIVE_INFINITY,
    2 ** 32,
    2 ** 31 - 1 + 0.5,
    Number.NaN,
    Number.MAX_VALUE,
  ]) {
    test(`keeps no clock of its own for a timeout of ${timeout} ms`, async () => {
      const runner = quiet();
      const { signal, exec } = deadline(runner, timeout);
      // With no clock, the runner's own signal is all there is to follow.
      assert.equal(signal, runner.signal);
      // A clock of 1 ms, begun before this one, has rung when this one does.
      await new Promise((resolve) => setTimeout(resolve, 100));
      assert.equal(signal.aborted, false, "the deadline fell with no timeout to fall before");
      const exit = await exec(["sh", "-c", "exit 0"]);
      assert.equal(exit.code, 0);
      assert.equal(exit.error, undefined);
    });
  }

  test("still follows the runner when it keeps no clock", () => {
    const runner = new AbortController();
    const { signal } = deadline(runner, Number.POSITIVE_INFINITY);
    runner.abort(new Error("test cancelled"));
    assert.equal(signal.aborted, true);
  });

  test("fails a decode that runs out of time with the reason, on bun as on node", async () => {
    // ffmpeg blocks opening a pipe nothing writes to, so the decode can only end by its deadline.
    const pipe = join(tmp.dir, "silent.fifo");
    execFileSync("mkfifo", [pipe]);
    const { signal } = deadline(quiet(), 1_500);
    await assert.rejects(
      withSignal(signal, () => decode(pipe)),
      /ffmpeg failed \(stopped, the test ran out of time/,
    );
  });

  test("stops a fixture's ffmpeg that takes the signal", async () => {
    const { signal } = deadline(quiet(), 1_000);
    await assert.rejects(
      video(join(tmp.dir, "long.mp4"), { w: 640, h: 360, fps: 30, frames: 1_000_000 }, signal),
      /stopped, the test ran out of time/,
    );
  });
});

describe("decode", () => {
  /** The samples as ffmpeg writes them to its stdout, with no file between. */
  const piped = (file: string) =>
    execFileSync(
      "ffmpeg",
      ["-v", "error", "-i", file, "-ac", "1", "-ar", "48000", "-f", "f32le", "-"],
      { maxBuffer: 1 << 24, timeout: runMs(), killSignal: "SIGKILL" },
    );

  mediaTest("returns the samples ffmpeg writes to stdout, for a wav and an mp3", async () => {
    const knock = join(tmp.dir, "knock.wav");
    writeFileSync(knock, wav(synthesize({ recipe: "knock", f0: 220 }, 1)));
    // Stereo at 44.1 kHz, so the decode has both to mix down and to resample.
    const sine = join(tmp.dir, "sine.mp3");
    await ffmpeg(["-f", "lavfi", "-i", "sine=f=440:d=2:sample_rate=44100", "-ac", "2", sine]);
    for (const file of [knock, sine]) {
      const expected = piped(file);
      const samples = await decode(file);
      assert.ok(expected.length > 0, `${file}: ffmpeg wrote no samples`);
      assert.equal(samples.byteLength, expected.length, file);
      assert.ok(Buffer.from(samples.buffer).equals(expected), `${file}: the samples differ`);
    }
  });

  mediaTest("leaves no fv-decode- folder behind when it fails", async () => {
    // A temp folder of this test's own: the shared one holds other suites' decodes.
    const own = mkdtempSync(join(tmp.dir, "tmp-"));
    const before = process.env.TMPDIR;
    process.env.TMPDIR = own;
    try {
      assert.equal(tmpdir(), own, "decode would not make its folder here");
      await assert.rejects(decode(join(own, "no-such.mp3")), /ffmpeg failed/);
      assert.deepEqual(readdirSync(own), []);
    } finally {
      if (before === undefined) delete process.env.TMPDIR;
      else process.env.TMPDIR = before;
    }
  });
});

describe("the fixtures' ffmpeg", () => {
  test("dies with a test runner that is killed, as a limit, Ctrl-C or a CI cancel kill it", async () => {
    const out = join(tmp.dir, "killed-runner.wav");
    const script = join(tmp.dir, "runner.mts");
    const fixtures = join(import.meta.dirname, "fixtures.ts");
    writeFileSync(
      script,
      `import { ffmpeg } from ${JSON.stringify(fixtures)};\n` +
        `await ffmpeg(["-re", "-f", "lavfi", "-i", "sine=d=120", ${JSON.stringify(out)}]);\n`,
    );
    // The runner leads its own process group, as a runner under `agentry run --limit` does.
    const runner = runtimeSpawn([process.execPath, script]);
    const pid = await writer(out);
    assert.ok(pid > 0, "the fixture's ffmpeg was not found");
    try {
      runner.kill("SIGKILL");
      await runner.exited;
      assert.ok(await gone(pid, DIES_MS), `ffmpeg ${pid} outlived its killed runner`);
    } finally {
      await killPid(pid);
    }
  });

  test("ffmpeg started through localExec in a scope dies with a killed runner too", async () => {
    const out = join(tmp.dir, "killed-scoped-runner.wav");
    const script = join(tmp.dir, "scoped-runner.mts");
    const exec = join(import.meta.dirname, "../../src/media/exec.ts");
    writeFileSync(
      script,
      `import { localExec, withSignal } from ${JSON.stringify(exec)};\n` +
        `const argv = ["ffmpeg", "-v", "error", "-re", "-f", "lavfi", "-i", "sine=d=120", ${JSON.stringify(out)}];\n` +
        "await withSignal(new AbortController().signal, () => localExec(argv));\n",
    );
    const runner = runtimeSpawn([process.execPath, script]);
    const pid = await writer(out);
    assert.ok(pid > 0, "the scoped ffmpeg was not found");
    try {
      runner.kill("SIGKILL");
      await runner.exited;
      assert.ok(await gone(pid, DIES_MS), `ffmpeg ${pid} outlived its killed runner`);
    } finally {
      await killPid(pid);
    }
  });

  test("ends with the test's deadline when it is given no signal", async () => {
    const stop = new AbortController();
    const out = join(tmp.dir, "scoped.mp4");
    const running = withSignal(stop.signal, () =>
      video(out, { w: 640, h: 360, fps: 30, frames: 1_000_000 }),
    );
    const pid = await writer(out);
    assert.ok(pid > 0, "the fixture's ffmpeg was not found");
    stop.abort(new Error("cut short"));
    await assert.rejects(running, /\(stopped, cut short\)/);
    assert.ok(await gone(pid, DIES_MS), `ffmpeg ${pid} outlived its deadline`);
  });
});

describe("withSignal", () => {
  test("ends a program localExec starts at any depth inside it, as a check's probe", async () => {
    const stop = new AbortController();
    let pid = 0;
    const onLine = (line: string) => {
      pid ||= Number(line);
      stop.abort(new Error("cut short"));
    };
    const deep = async () => {
      await new Promise((resolve) => setTimeout(resolve, 10));
      return localExec(LONG, { onLine });
    };
    // A run that only reports the cut waits out the ffmpeg, which is longer than this test may take.
    const exit = await withSignal(stop.signal, () => deep());
    assert.equal(exit.error, "stopped, cut short");
    assert.ok(await gone(pid, DIES_MS), `ffmpeg ${pid} outlived its scope`);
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

  test("ends work started withoutSignal with the shared signal, once that is aborted", async () => {
    const stop = new AbortController();
    const shared = new AbortController();
    let pid = 0;
    const cached = withSignal(
      stop.signal,
      () => withoutSignal(() => localExec(LONG, { onLine: (line) => (pid ||= Number(line)) })),
      shared.signal,
    );
    await until(() => pid > 0, "the cache's ffmpeg started");
    stop.abort(new Error("the test that started it ran out of time"));
    // Time to end it, if it did: a slow machine can only make this pass.
    await new Promise((resolve) => setTimeout(resolve, 300));
    assert.equal(await gone(pid, 0), false, "the cache ended with the test that started it");
    shared.abort(new Error("the file ended"));
    const exit = await cached;
    assert.equal(exit.error, "stopped, the file ended");
    assert.ok(await gone(pid, DIES_MS), `ffmpeg ${pid} outlived its file`);
  });

  test("ends the whole tree of a program it stops, as `uv run` starts a python", async () => {
    const stop = new AbortController();
    const pids: number[] = [];
    // An outer shell, an inner one and a sleep below it: three levels, none of them the leader.
    const tree = ["sh", "-c", "sh -c 'sleep 120 & echo $!; wait'; true"];
    const running = withSignal(stop.signal, () =>
      localExec(tree, { onLine: (line) => pids.push(Number(line)) }),
    );
    await until(() => pids.length > 0, "the program printed its pids");
    const [sleeper = 0] = pids;
    assert.ok(sleeper > 0, "the program's child never started");
    try {
      stop.abort(new Error("cut short"));
      assert.equal((await running).error, "stopped, cut short");
      assert.ok(await gone(sleeper, DIES_MS), `the child ${sleeper} outlived its program`);
    } finally {
      await killPid(sleeper);
    }
  });

  // The parent exits 0 as soon as the child it waits on dies. That child starts last, so a stop
  // that goes deepest first kills it first and still has its siblings to signal before the parent.
  // Each signal is followed by a pause, as on a loaded machine, so the parent has time to do that.
  test("reports a tree stopped although its parent would exit 0 once its child died", async () => {
    const siblings = 20;
    const carriedOn = join(tmp.dir, "carried-on");
    const tree = [
      "sh",
      "-c",
      `i=0; while [ $i -lt ${siblings} ]; do sleep 120 & echo $!; i=$((i+1)); done; ` +
        `sleep 120 & echo $!; wait $!; : > ${carriedOn}; exit 0`,
    ];
    const kill = process.kill;
    const pause = new Int32Array(new SharedArrayBuffer(4));
    const slow: typeof process.kill = (pid, signal) => {
      const sent = kill.call(process, pid, signal);
      if (signal === "SIGKILL") Atomics.wait(pause, 0, 0, 2);
      return sent;
    };
    for (let attempt = 1; attempt <= 20; attempt++) {
      const stop = new AbortController();
      const pids: number[] = [];
      let started = () => {};
      const all = new Promise<void>((resolve) => {
        started = resolve;
      });
      const running = withSignal(stop.signal, () =>
        localExec(tree, {
          onLine: (line) => {
            if (pids.push(Number(line)) > siblings) started();
          },
        }),
      );
      try {
        await Promise.race([all, running]);
        assert.equal(pids.length, siblings + 1, `run ${attempt}: the tree never started`);
        process.kill = slow;
        stop.abort(new Error("cut short"));
        process.kill = kill;
        const exit = await running;
        assert.equal(exit.error, "stopped, cut short", `run ${attempt}, exit ${exit.code}`);
        assert.equal(existsSync(carriedOn), false, `run ${attempt}: the parent ran on`);
        for (const pid of pids) {
          assert.ok(await gone(pid, DIES_MS), `run ${attempt}: ${pid} outlived its program`);
        }
      } finally {
        process.kill = kill;
        stop.abort();
        for (const pid of pids) await killPid(pid);
      }
    }
  });

  // As the reap of a program's group did for one started unscoped: a child it left behind goes,
  // whether it holds the program's pipes or not.
  for (const [how, child] of [
    ["holding its pipes", "sleep 120 &"],
    ["with pipes of its own", "sleep 120 >/dev/null 2>&1 &"],
  ]) {
    test(`leaves no background child behind, ${how}, when it exits normally`, async () => {
      let pid = 0;
      const exit = await withSignal(new AbortController().signal, () =>
        localExec(["sh", "-c", `${child} echo $!`], {
          onLine: (line) => (pid ||= Number(line)),
        }),
      );
      assert.equal(exit.code, 0);
      assert.equal(exit.error, undefined);
      assert.ok(pid > 0, "the background child never started");
      try {
        assert.ok(await gone(pid, DIES_MS), `the child ${pid} outlived its program`);
      } finally {
        await killPid(pid);
      }
    });
  }

  for (const code of [0, 3]) {
    test(`leaves the exit of a program that had already exited ${code} as it was`, async () => {
      const pidFile = join(tmp.dir, `exited-${code}.pid`);
      const stop = new AbortController();
      const running = withSignal(stop.signal, () =>
        localExec(["sh", "-c", `echo $$ > ${pidFile}; exit ${code}`]),
      );
      // The event loop stays blocked from here to the abort: the exit has happened, unobserved.
      awaitExitSync(pidFile);
      stop.abort(new Error("cut short"));
      const exit = await running;
      assert.equal(exit.code, code);
      assert.equal(exit.error, undefined);
    });
  }

  test("reports a program stopped that was running at the abort and still exited 0", async () => {
    const stop = new AbortController();
    const running = withSignal(stop.signal, () => localExec(["sh", "-c", "sleep 0.3"]));
    // The signal is lost, as when the program ends by itself just as the stop reaches it.
    const kill = process.kill;
    process.kill = () => true;
    try {
      stop.abort(new Error("cut short"));
    } finally {
      process.kill = kill;
    }
    const exit = await running;
    assert.equal(exit.code, 0);
    assert.equal(exit.error, "stopped, cut short");
  });

  test("signals nothing when it stops a program that could not start", async () => {
    const stop = new AbortController();
    const signalled: number[] = [];
    const kill = process.kill;
    // Stubbed for the whole run: a stop that took pid 0 for a program would reach every process.
    process.kill = (pid) => {
      signalled.push(pid);
      return true;
    };
    try {
      const running = withSignal(stop.signal, () => localExec([join(tmp.dir, "no-such-program")]));
      stop.abort(new Error("cut short"));
      const exit = await running;
      assert.equal(exit.code, null);
      assert.match(exit.error ?? "", /ENOENT/);
      assert.deepEqual(signalled, []);
    } finally {
      process.kill = kill;
    }
  });

  test("gives a program its exit, signal, streams and cwd, and no open fd 3", async () => {
    const scoped = async (script: string) => {
      const lines: string[] = [];
      const exit = await withSignal(new AbortController().signal, () =>
        localExec(["sh", "-c", script], { cwd: tmp.dir, onLine: (line) => lines.push(line) }),
      );
      return { exit, lines };
    };
    const script = "cat; pwd -P; { true >&3; } 2>/dev/null && echo open; echo bad >&2; exit 7";
    const { exit, lines } = await scoped(script);
    assert.deepEqual(exit, { code: 7, signal: null, stderr: "bad\n" });
    assert.deepEqual(lines, [realpathSync(tmp.dir)]);
    assert.equal((await scoped("kill -TERM $$")).exit.signal, "SIGTERM");
  });

  test("names the program that could not start, not the shell that watches one", async () => {
    for (const [argv, cwd] of [
      [["no-such-program"], tmp.dir],
      [["true"], join(tmp.dir, "no-such-folder")],
    ] as const) {
      // What a spawn with no shell reports, in the runtime's own words.
      const direct = await new Promise<string>((resolve) => {
        try {
          const child = spawn(argv[0], [], { cwd });
          (child as unknown as EventEmitter).once("error", (e: Error) => resolve(e.message));
        } catch (e) {
          resolve((e as Error).message);
        }
      });
      const exit = await withSignal(new AbortController().signal, () => localExec(argv, { cwd }));
      assert.equal(exit.code, null);
      assert.equal(exit.error, direct);
    }
  });

  // A child in a group of its own holds the pipes, so the exit is seen before the run settles, and
  // the program's pid and group are no longer its own.
  test("signals nothing once it has seen the exit, while the pipes drain", async () => {
    const script =
      'const { spawn } = require("node:child_process");' +
      'const held = spawn("sleep", ["120"], { detached: true, stdio: "inherit" }); held.unref();' +
      'console.log(process.pid + " " + held.pid);';
    const stop = new AbortController();
    let pids: number[] = [];
    const running = withSignal(stop.signal, () =>
      localExec([process.execPath, "-e", script], {
        onLine: (line) => (pids = line.split(" ").map(Number)),
      }),
    );
    await until(() => pids.length > 0, "the program printed its pids");
    const [program = 0, held = 0] = pids;
    const kill = process.kill;
    try {
      assert.ok(await gone(program, DIES_MS), "the program never exited");
      const signalled: number[] = [];
      process.kill = (pid) => {
        signalled.push(pid);
        return true;
      };
      stop.abort(new Error("cut short"));
      process.kill = kill;
      // The pipes are drained only now.
      await killPid(held);
      const exit = await running;
      assert.deepEqual(signalled, []);
      assert.equal(exit.code, 0);
      assert.equal(exit.error, undefined);
    } finally {
      process.kill = kill;
      await killPid(held);
    }
  });

  test("fails a run that was stopped, even one that exits 0", async () => {
    const exec = async () => ({ code: 0, signal: null, stderr: "", error: "stopped, cut short" });
    await assert.rejects(run(exec, ["ffmpeg"]), /ffmpeg failed \(stopped, cut short\)/);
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

describe("a scoped program's runner", () => {
  const EXEC = JSON.stringify(join(import.meta.dirname, "../../src/media/exec.ts"));
  const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

  /**
   * Runs a runner, leading its own group, whose scoped program is `script`, which writes its pid to
   * the file `script` is given and becomes a long sleep. `kill` is what ends the runner from here.
   */
  async function orphans(
    script: (pidFile: string) => string,
    kill: (runner: number, pidFile: string) => Promise<void> = async () => {},
  ): Promise<void> {
    const dir = mkdtempSync(join(tmp.dir, "runner-"));
    const pidFile = join(dir, "pid");
    const file = join(dir, "runner.mts");
    writeFileSync(
      file,
      `import { localExec, withSignal } from ${EXEC};\n` +
        `const script = ${JSON.stringify(script(pidFile))}.replaceAll("RUNNER", String(process.pid));\n` +
        `await withSignal(new AbortController().signal, () => localExec(["sh", "-c", script]));\n`,
    );
    const runner = spawn(process.execPath, [file], { detached: true, stdio: "ignore" });
    const died = new Promise((resolve) =>
      (runner as unknown as EventEmitter).once("exit", resolve),
    );
    let pid = 0;
    try {
      await kill(runner.pid ?? 0, pidFile);
      await died;
      // The program may still be writing its pid; if it was killed first, it never does. Where it
      // takes longer than this, there is nothing to look for, and the test passes.
      for (let i = 0; i < 100 && !pid; i++, await pause(10)) {
        pid = existsSync(pidFile) ? Number(readFileSync(pidFile, "utf8")) : 0;
      }
      if (pid) assert.ok(await gone(pid, DIES_MS), `the program ${pid} outlived its runner`);
    } finally {
      await killPid(pid);
    }
  }

  // No time passes between the program's start and its runner's end.
  test("takes the program along when it is killed as the program starts", async () => {
    for (let i = 0; i < 5; i++) {
      await orphans((pidFile) => `echo $$ > ${pidFile}; kill -KILL -RUNNER; exec sleep 120`);
    }
  });

  // The runner's group is killed a moment after the program is seen running.
  test("takes the program along when it is killed soon after the program starts", async () => {
    for (const delay of [0, 0, 10, 10, 50]) {
      await orphans(
        (pidFile) => `echo $$ > ${pidFile}; exec sleep 120`,
        async (runner, pidFile) => {
          const late = performance.now() + waitMs();
          while (!existsSync(pidFile) && performance.now() < late) await pause(1);
          await pause(delay);
          process.kill(-runner, "SIGKILL");
        },
      );
    }
  });

  // Debian's and Ubuntu's `sh`, which refuses some forms of `kill` that bash takes.
  test("is watched by a script dash runs", {
    skip: !existsSync("/bin/dash"),
  }, async () => {
    const program = spawn("/bin/dash", ["-c", WATCHED, "sh", "sleep", "120"], {
      detached: true,
      stdio: ["ignore", "ignore", "ignore", "pipe"],
    });
    const ended = new Promise((resolve) =>
      (program as unknown as EventEmitter).once("exit", (_, signal) => resolve(signal)),
    );
    try {
      await pause(100);
      program.stdio[3]?.destroy();
      // By itself it would end with no signal.
      assert.equal(await ended, "SIGKILL");
    } finally {
      await killAndWait(program);
    }
  });
});

describe("test from the deadline helper", () => {
  // A bun run of its own has bun's 5 s limit unless told.
  const BUN_TEST = ["test", "--timeout", String(TEST_MS)];

  mediaTest(
    "with a timeout of Infinity runs its programs",
    { timeout: Number.POSITIVE_INFINITY },
    async (_t, signal) => {
      // A clock of 1 ms, begun before this one, has rung when this one does.
      await new Promise((resolve) => setTimeout(resolve, 100));
      assert.equal(signal.aborted, false);
      const exit = await localExec(["sh", "-c", "exit 0"]);
      assert.equal(exit.code, 0);
      assert.equal(exit.error, undefined);
    },
  );

  mediaTest("runs its body inside its deadline", async (_t, signal) => {
    assert.equal(execSignal(), signal);
    assert.equal(signal.aborted, false);
  });

  // Node starts the first test during the await, so the file has no test left to finish when the
  // second registers. Should half a second be too short for that, the test passes all the same.
  test("shares work with a test registered after a top-level await", async () => {
    const file = join(mkdtempSync(join(tmp.dir, "tla-")), "tla.test.mts");
    const helper = JSON.stringify(join(import.meta.dirname, "../helpers/deadline.ts"));
    const exec = JSON.stringify(join(import.meta.dirname, "../../src/media/exec.ts"));
    writeFileSync(
      file,
      `import assert from "node:assert/strict";\n` +
        `import { localExec, withoutSignal } from ${exec};\n` +
        `import { test } from ${helper};\n` +
        `test("a quick first test", async () => {});\n` +
        `await new Promise((resolve) => setTimeout(resolve, 500));\n` +
        `test("a later test's shared work runs", async () => {\n` +
        `  const exit = await withoutSignal(() => localExec(["sh", "-c", "exit 0"]));\n` +
        `  assert.equal(exit.error, undefined);\n` +
        `  assert.equal(exit.code, 0);\n` +
        `});\n`,
    );
    let out = "";
    // Node runs a test file it is handed directly; it skips a `--test` run from within a test.
    const args = process.versions.bun ? [...BUN_TEST, file] : [file];
    const run = await runtimeSpawn([process.execPath, ...args], {
      cwd: join(file, ".."),
      // Node's runner sets it, and a file that inherits it reports in binary.
      env: { ...process.env, NODE_TEST_CONTEXT: undefined },
      onLine: (line) => (out += `${line}\n`),
    }).exited;
    assert.equal(run.code, 0, `${out}${run.stderr}`);
  });

  for (const nextFile of ["a plain node:test file", "a file that uses the helper"]) {
    test(`ends the work its tests share when its file ends, before ${nextFile}`, async () => {
      // A test that times out awaiting a cached build, in the second of three files (bun runs them
      // in one process, so the first is not the one that times out).
      const dir = mkdtempSync(join(tmp.dir, "orphan-"));
      const pidFile = join(dir, "cached.pid");
      const seenFile = join(dir, "seen-by-next");
      const files = ["0-first", "1-times-out", "2-next"].map((n) => join(dir, `${n}.test.mts`));
      const helper = JSON.stringify(join(import.meta.dirname, "../helpers/deadline.ts"));
      const exec = JSON.stringify(join(import.meta.dirname, "../../src/media/exec.ts"));
      const plain = nextFile.startsWith("a plain");
      writeFileSync(
        files[0] as string,
        `import { test } from ${helper};\ntest("runs a program", async () => {});\n`,
      );
      writeFileSync(
        files[1] as string,
        `import { writeFileSync } from "node:fs";\n` +
          `import { localExec, withoutSignal } from ${exec};\n` +
          `import { test } from ${helper};\n` +
          // Its deadline, 35 s of the 40, falls as the build has started.
          `const start = globalThis.setTimeout;\n` +
          `const late = [];\n` +
          `globalThis.setTimeout = (fn, ms, ...rest) => {\n` +
          `  if (ms === 35_000) late.push(fn);\n` +
          `  return start(fn, ms, ...rest);\n` +
          `};\n` +
          `const onLine = (line) => { writeFileSync(${JSON.stringify(pidFile)}, line); for (const fall of late) fall(); };\n` +
          `test("awaits a cached build and runs out of time", { timeout: 40_000 }, async () => {\n` +
          `  await withoutSignal(() => localExec(${JSON.stringify(LONG)}, { onLine }));\n` +
          `});\n`,
      );
      writeFileSync(
        files[2] as string,
        `import { readFileSync, writeFileSync } from "node:fs";\n` +
          (plain ? `import { test } from "node:test";\n` : `import { test } from ${helper};\n`) +
          `test("looks for the build's ffmpeg", async () => {\n` +
          `  const pid = Number(readFileSync(${JSON.stringify(pidFile)}, "utf8"));\n` +
          `  const until = Date.now() + ${DIES_MS};\n` +
          `  let alive = true;\n` +
          `  // The kill is sent as the file ends; the process needs a moment to be reaped.\n` +
          `  while (alive && Date.now() < until) {\n` +
          `    try { process.kill(pid, 0); await new Promise((r) => setTimeout(r, 20)); } catch { alive = false; }\n` +
          `  }\n` +
          `  writeFileSync(${JSON.stringify(seenFile)}, String(alive));\n` +
          `});\n`,
      );
      // Bun runs the files one after the other in one process, node in a process each.
      const runs = process.versions.bun ? [[...BUN_TEST, ...files]] : files.map((f) => [f]);
      // Node waits for a running ffmpeg before it exits: a file that leaves it exits after this
      // test's own limit.
      for (const args of runs) {
        await runtimeSpawn([process.execPath, ...args], { cwd: dir }).exited;
      }
      const pid = Number(readFileSync(pidFile, "utf8"));
      assert.ok(pid > 0, "the cached build never started");
      try {
        assert.equal(readFileSync(seenFile, "utf8"), "false", "the next file found ffmpeg alive");
        assert.ok(await gone(pid, DIES_MS), `ffmpeg ${pid} outlived its file`);
      } finally {
        await killPid(pid);
      }
    });
  }
});

describe("abortable", () => {
  test("without a signal, runs to the end like localExec", async () => {
    const exit = await abortable()(["sh", "-c", "exit 3"]);
    assert.equal(exit.code, 3);
    assert.equal(exit.error, undefined);
  });
});

/**
 * Run in an engine of its own, started with fake secrets: a spawn given no environment may hand on
 * the one its process started with, which setting `process.env` here would not change. Prints what
 * `localExec`'s children saw, outside and inside a scope, then aborts a scoped program so that
 * `ps` runs, and reads the machine's load.
 */
const ENGINE = `
const print = [process.execPath, "-e", "console.log(JSON.stringify(process.env))"];
(async () => {
  const { localExec, withSignal } = await import(process.env.FV_EXEC);
  const { readMachineLoad } = await import(process.env.FV_HEADROOM);
  const seen = {};
  for (const scoped of [false, true]) {
    for (const env of [undefined, { ...process.env, FV_JOB: "job" }]) {
      let out = "";
      const options = { ...(env ? { env } : {}), onLine: (line) => (out += line) };
      const start = () => localExec(print, options);
      await (scoped ? withSignal(new AbortController().signal, start) : start());
      seen[(scoped ? "scoped" : "unscoped") + (env ? " passed" : " inherited")] = out;
    }
  }
  const stop = new AbortController();
  const onLine = () => stop.abort();
  await withSignal(stop.signal, () => localExec(["sh", "-c", "echo up; exec sleep 120"], { onLine }));
  await readMachineLoad();
  console.log(JSON.stringify(seen));
})();
`;

describe("programs the engine starts get no secret", () => {
  const FAKE = {
    ELEVENLABS_API_KEY: "sk_FAKEKEY0123456789abcdef",
    ELEVENLABS_VOICE_ID: "Vq7FakeVoiceId99XyZ",
  };
  let seen: Record<string, string> | undefined;
  let bin = "";
  let base: Record<string, string> = {};

  /** Runs the engine once, with a `ps` and a `sysctl` first on its PATH that record theirs. */
  function start(): void {
    // Only a run that succeeded is kept, so every test of a failed one shows its error.
    if (seen) return;
    bin = mkdtempSync(join(tmp.dir, "bin-"));
    const fake = (name: string, then: string) =>
      writeFileSync(join(bin, name), `#!/bin/sh\nenv > "$0.env"\n${then}\n`, { mode: 0o755 });
    fake("ps", 'exec /bin/ps "$@"');
    fake("sysctl", "echo 50");
    base = {
      PATH: `${bin}${delimiter}${process.env.PATH ?? ""}`,
      HOME: tmp.dir,
      FV_KEPT: "kept",
    };
    const src = (path: string) =>
      pathToFileURL(join(import.meta.dirname, "..", "..", "src", path)).href;
    const out = execFileSync(process.execPath, ["-e", ENGINE], {
      env: {
        ...base,
        ...FAKE,
        FV_EXEC: src("media/exec.ts"),
        FV_HEADROOM: src("jobs/headroom.ts"),
      },
      encoding: "utf8",
      timeout: runMs(),
    });
    seen = JSON.parse(out);
  }

  /** `text` holds neither a secret's name nor its value. */
  function assertClean(text: string): void {
    for (const [name, value] of Object.entries(FAKE)) {
      assert.ok(!text.includes(name), `${name} reached the child`);
      assert.ok(!text.includes(value), `the value of ${name} reached the child`);
    }
  }

  for (const path of ["unscoped", "scoped"]) {
    for (const given of ["inherited", "passed"]) {
      test(`from localExec, ${path}, its environment ${given}`, () => {
        start();
        const text = seen?.[`${path} ${given}`] ?? "";
        assertClean(text);
        const env = JSON.parse(text);
        const arrived = given === "passed" ? { ...base, FV_JOB: "job" } : base;
        for (const [name, value] of Object.entries(arrived)) {
          assert.ok(env[name] === value, `${name} did not reach the child`);
        }
      });
    }
  }

  for (const [name, skip] of [
    ["ps", false],
    ["sysctl", platform() !== "darwin"],
  ] as const) {
    test(`from the engine's own ${name}`, { skip }, () => {
      start();
      const text = readFileSync(join(bin, `${name}.env`), "utf8");
      assertClean(text);
      assert.ok(text.includes("FV_KEPT=kept"), "FV_KEPT did not reach the child");
      assert.ok(text.includes(`HOME=${tmp.dir}`), "HOME did not reach the child");
      assert.ok(text.includes(`PATH=${bin}`), "PATH did not reach the child");
    });
  }
});
