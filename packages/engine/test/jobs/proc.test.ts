/** The process port on each adapter this runtime loads: `Bun.spawn` and its Node twin (AC11). */
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { gone, SLEEPER, SPAWNS } from "./helpers.ts";

for (const { name, spawn } of SPAWNS) {
  describe(`process port on ${name}`, () => {
    test("hands stdout over line by line and reports the exit code and the stderr tail", async () => {
      const lines: string[] = [];
      const proc = spawn(
        [process.execPath, "-e", "console.log('a\\nb'); console.error('oops'); process.exit(3)"],
        { onLine: (line) => lines.push(line) },
      );
      const exit = await proc.exited;
      assert.deepEqual(lines, ["a", "b"]);
      assert.equal(exit.code, 3);
      assert.equal(exit.signal, null);
      assert.match(exit.stderr, /oops/);
    });

    test("reports the signal that ended a process", async () => {
      const lines: string[] = [];
      let ready: () => void = () => {};
      const started = new Promise<void>((r) => {
        ready = r;
      });
      const proc = spawn([process.execPath, SLEEPER, "10000"], {
        onLine: (line) => {
          lines.push(line);
          ready();
        },
      });
      await started;
      proc.kill("SIGTERM");
      const exit = await proc.exited;
      assert.equal(exit.code, null);
      assert.equal(exit.signal, "SIGTERM");
    });

    test("a command that cannot start settles with an error instead of throwing", async () => {
      const exit = await spawn(["framevise-no-such-command"]).exited;
      assert.equal(exit.code, null);
      assert.match(exit.error ?? "", /ENOENT|no such file|not found/i);
    });

    test("an argument the OS refuses (a NUL byte) settles with an error instead of throwing", async () => {
      const exit = await spawn([process.execPath, "a\0b"]).exited;
      assert.equal(exit.code, null);
      assert.ok(exit.error, "no error was reported");
    });

    test("kill reaches everything in the process group", async () => {
      const lines: string[] = [];
      let ready: () => void = () => {};
      const started = new Promise<void>((r) => {
        ready = r;
      });
      const proc = spawn([process.execPath, SLEEPER, "10000", "grandchild"], {
        onLine: (line) => {
          lines.push(line);
          if (line.startsWith("grandchild ")) ready();
        },
      });
      await started;
      const grandchild = Number(lines.find((l) => l.startsWith("grandchild "))?.split(" ")[1]);
      proc.kill("SIGKILL");
      await proc.exited;
      assert.ok(await gone(grandchild), "the grandchild survived the group kill");
    });
  });
}
