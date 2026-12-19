import { afterEach, describe, expect, jest, test } from "bun:test";
import { spawnSync } from "node:child_process";
import {
  appendFileSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { ask, waitForEvent } from "./checks.ts";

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
