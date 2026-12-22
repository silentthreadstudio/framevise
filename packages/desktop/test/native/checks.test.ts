import { afterEach, describe, expect, jest, test } from "bun:test";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import {
  appendFileSync,
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { PassThrough } from "node:stream";
import { ask, launched, processes, stopAll, strayHint, waitForEvent } from "./checks.ts";

describe("waitForEvent", () => {
  let root = "";
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  /** An events folder whose events.jsonl lives elsewhere, so appending to it never wakes a watcher on the folder. */
  function unwatchedEvents() {
    root = mkdtempSync(join(tmpdir(), "framevise-events-"));
    const dir = join(root, "events");
    const target = join(root, "elsewhere", "events.jsonl");
    mkdirSync(dir);
    mkdirSync(join(root, "elsewhere"));
    writeFileSync(target, "");
    symlinkSync(target, join(dir, "events.jsonl"));
    const append = (event: object) => appendFileSync(target, `${JSON.stringify(event)}\n`);
    return { dir, append };
  }

  test("finds an event that fs.watch never reports", async () => {
    const { dir, append } = unwatchedEvents();
    const found = waitForEvent(dir, (e) => e.event === "route", 2000);
    setTimeout(() => append({ t: 1, pid: 7, event: "route", gateId: "43" }), 50);
    expect(await found).toMatchObject({ event: "route", gateId: "43" });
  });

  test("rejects when no event matches in time", async () => {
    const { dir, append } = unwatchedEvents();
    append({ t: 1, pid: 7, event: "capture" });
    await expect(waitForEvent(dir, (e) => e.event === "route", 400)).rejects.toThrow(
      "no matching event within 400 ms",
    );
  });

  test("waits past a half-written last line until it is whole", async () => {
    root = mkdtempSync(join(tmpdir(), "framevise-events-"));
    const dir = join(root, "events");
    const file = join(dir, "events.jsonl");
    mkdirSync(dir);
    writeFileSync(file, `${JSON.stringify({ t: 1, pid: 7, event: "capture" })}\n`);
    const found = waitForEvent(dir, (e) => e.event === "route", 3000);
    setTimeout(() => appendFileSync(file, '{"t":2,"pid":7,"ev'), 50);
    setTimeout(() => appendFileSync(file, 'ent":"route"}\n'), 700);
    expect(await found).toMatchObject({ t: 2, event: "route" });
  });

  describe("a corrupt line before the last", () => {
    afterEach(() => jest.useRealTimers());

    function eventsFile(content: string) {
      root = mkdtempSync(join(tmpdir(), "framevise-events-"));
      const dir = join(root, "events");
      const file = join(dir, "events.jsonl");
      mkdirSync(dir);
      writeFileSync(file, content);
      return { dir, file };
    }

    test("rejects and stops its timers when the line is there from the start", async () => {
      jest.useFakeTimers();
      const { dir } = eventsFile(`{garbage\n${JSON.stringify({ t: 1, pid: 7, event: "route" })}\n`);
      const found = waitForEvent(dir, (e) => e.event === "route", 1000);
      await expect(found).rejects.toBeInstanceOf(SyntaxError);
      expect(jest.getTimerCount()).toBe(0);
    });

    test("rejects and stops its timers when the line is appended while it waits", async () => {
      jest.useFakeTimers();
      const { dir, file } = eventsFile(`${JSON.stringify({ t: 1, pid: 7, event: "capture" })}\n`);
      const found = waitForEvent(dir, (e) => e.event === "route", 1000);
      appendFileSync(file, `{garbage\n${JSON.stringify({ t: 2, pid: 7, event: "route" })}\n`);
      jest.advanceTimersByTime(200);
      await expect(found).rejects.toBeInstanceOf(SyntaxError);
      expect(jest.getTimerCount()).toBe(0);
    });

    // Fake timers do not count the fs.watch handle: only a real process that exits by itself shows it is closed.
    test("lets the process exit once it rejects, watcher closed", () => {
      const { dir, file } = eventsFile(`${JSON.stringify({ t: 1, pid: 7, event: "capture" })}\n`);
      const script = `
        import { appendFileSync } from "node:fs";
        import { waitForEvent } from ${JSON.stringify(join(import.meta.dir, "checks.ts"))};
        setTimeout(() => appendFileSync(${JSON.stringify(file)}, '{garbage\\n{"t":2,"pid":7,"event":"route"}\\n'), 50);
        try {
          await waitForEvent(${JSON.stringify(dir)}, (e) => e.event === "route", 60_000);
          console.log("resolved");
        } catch (error) {
          console.log(error.constructor.name);
        }`;
      const run = spawnSync(process.execPath, ["--eval", script], {
        encoding: "utf8",
        timeout: 5000,
      });
      expect({ signal: run.signal, status: run.status, out: run.stdout.trim() }).toEqual({
        signal: null,
        status: 0,
        out: "SyntaxError",
      });
    }, 10_000);
  });
});

describe("ask", () => {
  const terminal = () => ({ input: new PassThrough(), output: new PassThrough() });

  test("resolves when the person presses Enter", async () => {
    const { input, output } = terminal();
    const asked = ask("Press Enter", input, output);
    input.write("\n");
    await expect(asked).resolves.toBeUndefined();
  });

  test("resolves when stdin ends, as with < /dev/null or Ctrl-D", async () => {
    const { input, output } = terminal();
    const asked = ask("Press Enter", input, output);
    input.end();
    await expect(asked).resolves.toBeUndefined();
  });
});

describe.skipIf(process.platform !== "darwin")("stopAll (macOS only)", () => {
  let root = "";
  const pids: number[] = [];
  afterEach(() => {
    for (const pid of pids.splice(0)) {
      try {
        process.kill(pid, "SIGKILL");
      } catch {}
    }
    rmSync(root, { recursive: true, force: true });
  });

  /** An events folder and the check app's main path, which every process here takes as its argv[0]. */
  function setup() {
    root = mkdtempSync(join(tmpdir(), "framevise-stop-"));
    const events = join(root, "events");
    mkdirSync(events);
    const main = join(root, "Framevise Check.app/Contents/MacOS/Electron");
    // By default the app logs a second after launch: a log in its start second does not count.
    const log = (pid: number, t = Date.now() + 1000) =>
      appendFileSync(
        join(events, "events.jsonl"),
        `${JSON.stringify({ t, pid, event: "start" })}\n`,
      );
    return { events, main, log };
  }

  /** Starts `cmd` in its own process group, as LaunchServices starts an app, named `argv0`. */
  function launch(cmd: string, args: string[], argv0: string) {
    const child = spawn(cmd, args, { argv0, detached: true, stdio: "ignore" });
    if (child.pid === undefined) throw new Error(`could not start ${cmd}`);
    pids.push(child.pid);
    // With two @types/node versions installed, ChildProcess loses its EventEmitter methods at type level.
    const emitter = child as unknown as {
      once(
        event: "exit",
        listener: (code: number | null, signal: NodeJS.Signals | null) => void,
      ): void;
    };
    const exited = new Promise<NodeJS.Signals | null>((resolve) =>
      emitter.once("exit", (_code, signal) => resolve(signal)),
    );
    return { pid: child.pid, exited };
  }

  const running = (pid: number) => {
    try {
      process.kill(pid, 0);
      return true;
    } catch {
      return false;
    }
  };

  const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

  /** Whether `pid` is gone within `ms`: kill(pid, 0) can still succeed for a few ms after it left ps. */
  async function goneWithin(pid: number, ms = 1000): Promise<boolean> {
    const end = Date.now() + ms;
    while (running(pid)) {
      if (Date.now() >= end) return false;
      await delay(20);
    }
    return true;
  }

  /** Whether a child started here still runs after `ms`, time for a stray signal to land. */
  const stillRunningAfter = (child: { exited: Promise<unknown> }, ms = 300) =>
    Promise.race([child.exited.then(() => false), delay(ms).then(() => true)]);

  /** The pid of `parent`'s first child, once it has one. */
  async function childOf(parent: number): Promise<number> {
    for (let i = 0; i < 100; i++) {
      const table = execFileSync("ps", ["-A", "-o", "pid=,ppid="], { encoding: "utf8" });
      for (const line of table.split("\n")) {
        const [pid, ppid] = line.trim().split(/\s+/).map(Number);
        if (ppid === parent && pid !== undefined) {
          pids.push(pid);
          return pid;
        }
      }
      await new Promise((r) => setTimeout(r, 20));
    }
    throw new Error(`process ${parent} started no child`);
  }

  test("stops the logged process and its helper; an unrelated one with its command line survives", async () => {
    const { events, main, log } = setup();
    const check = launch("/bin/bash", ["-c", "/bin/sleep 30 & wait"], main);
    const helper = await childOf(check.pid);
    const unrelated = launch("/bin/sleep", ["30"], main);
    log(check.pid);

    await stopAll(events);

    expect(await check.exited).toBe("SIGTERM");
    expect(await goneWithin(helper)).toBe(true);
    expect(await stillRunningAfter(unrelated)).toBe(true);
  });

  test("leaves a logged pid alone when its process started after the log (a reused pid)", async () => {
    const { events, main, log } = setup();
    const reused = launch("/bin/sleep", ["30"], main);
    log(reused.pid, Date.now() - 5000);

    await stopAll(events);

    expect(await stillRunningAfter(reused)).toBe(true);
  });

  test("escalates to SIGKILL by pid when the process and its helper ignore SIGTERM", async () => {
    const { events, main, log } = setup();
    const check = launch("/bin/bash", ["-c", "trap '' TERM; /bin/sleep 30 & wait"], main);
    const helper = await childOf(check.pid);
    log(check.pid);

    await stopAll(events, 300);

    expect(await check.exited).toBe("SIGKILL");
    expect(await goneWithin(helper)).toBe(true);
  });

  // Targets only, no signal: a regression here must not get to SIGTERM every process on the Mac.
  test("never targets pid 1, the runner or its ancestors, even when the log names them", () => {
    const table = processes();
    const later = Date.now() + 60_000;
    const logged = new Map([1, process.pid, process.ppid].map((pid) => [pid, later]));

    expect(launched(logged, table)).toEqual([]);
  });

  test("targets a logged process only when it started in a second before the log", async () => {
    const { main } = setup();
    const check = launch("/bin/sleep", ["30"], main);
    const row = processes().find((p) => p.pid === check.pid);
    if (!row) throw new Error("the process is not in the table");
    const targeted = (t: number) =>
      launched(new Map([[check.pid, t]]), processes()).some((p) => p.pid === check.pid);

    expect({
      sameSecond: targeted(row.start + 999),
      nextSecond: targeted(row.start + 1000),
    }).toEqual({
      sameSecond: false,
      nextSecond: true,
    });
  });

  test("stops the helpers a logged process left in its group after it exited", async () => {
    const { events, main, log } = setup();
    const helperFile = join(root, "helper.pid");
    const leader = launch("/bin/bash", ["-c", `/bin/sleep 30 & echo $! > "${helperFile}"`], main);
    await leader.exited;
    const helper = Number(readFileSync(helperFile, "utf8"));
    pids.push(helper);
    log(leader.pid);

    await stopAll(events);

    expect(await goneWithin(helper)).toBe(true);
  });

  /** A real executable inside the run's bundle: /bin/sleep, copied and signed again so it may run. */
  function bundled(main: string) {
    mkdirSync(dirname(main), { recursive: true });
    copyFileSync("/bin/sleep", main);
    expect(spawnSync("codesign", ["--force", "--sign", "-", main]).status).toBe(0);
    return dirname(dirname(dirname(main)));
  }

  // The relaunched app can route, capture and be done within the second it started in.
  test("stops what runs from the run's bundle, logged in its start second or never logged", async () => {
    const { events, main, log } = setup();
    const app = bundled(main);
    const quick = launch(main, ["30"], main);
    const silent = launch(main, ["30"], "anything");
    log(quick.pid, Date.now());

    expect(await stopAll(events, 5000, app)).toBeUndefined();

    expect([await quick.exited, await silent.exited]).toEqual(["SIGTERM", "SIGTERM"]);
  });

  test("leaves a process that only takes the bundle's path as its name", async () => {
    const { events, main } = setup();
    const app = bundled(main);
    const impostor = launch("/bin/sleep", ["30"], main);

    expect(await stopAll(events, 300, app)).toBeUndefined();

    expect(await stillRunningAfter(impostor)).toBe(true);
  });

  test("names by pid what it could not stop", async () => {
    const { events, main } = setup();
    const app = bundled(main);
    const stubborn = launch(main, ["30"], main);

    const left = await stopAll(events, 100, app, () => true);

    expect(left).toBe(`still running after SIGTERM and SIGKILL: pid ${stubborn.pid}`);
  });

  test("names a running check app, without stopping it, when nothing was logged", async () => {
    const { events, main } = setup();
    const stray = launch("/bin/sleep", ["30"], main);

    const hint = strayHint(events);

    expect(hint).toContain("may hold the single-instance lock");
    expect(hint).toContain(`pid ${stray.pid} (${main})`);
    expect(await stillRunningAfter(stray)).toBe(true);
  });

  test("gives no stray hint once the app has logged", async () => {
    const { events, main, log } = setup();
    log(launch("/bin/sleep", ["30"], main).pid);

    expect(strayHint(events)).toBeUndefined();
  });
});
