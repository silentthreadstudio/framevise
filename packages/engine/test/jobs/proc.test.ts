/** The process port on each adapter this runtime loads: `Bun.spawn` and its Node twin. */
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { waitMs } from "../helpers/spawning.ts";
import { gone, HELD_MS, SLEEPER, SPAWNS } from "./helpers.ts";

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
      const proc = spawn([process.execPath, SLEEPER, String(HELD_MS)], {
        onLine: (line) => {
          lines.push(line);
          ready();
        },
      });
      await started;
      assert.equal(proc.kill("SIGTERM"), true);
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

    test("settles when the process exits, killing a leftover child that still holds its pipes", async () => {
      const lines: string[] = [];
      // The child outlasts the test's own limit: to wait for it is to fail.
      const proc = spawn(["sh", "-c", "sleep 90 & echo $!; echo leader-done"], {
        onLine: (line) => lines.push(line),
      });
      const exit = await proc.exited;
      assert.equal(exit.code, 0);
      assert.equal(lines[1], "leader-done");
      assert.ok(await gone(Number(lines[0])), "the leftover child outlived its leader");
    });

    test("keeps only the last 4 KB of stderr", async () => {
      const exit = await spawn([
        process.execPath,
        "-e",
        "process.stderr.write('x'.repeat(10000) + 'END')",
      ]).exited;
      assert.equal(exit.stderr.length, 4096);
      assert.ok(exit.stderr.endsWith("xEND"));
    });

    test("kill answers false, without throwing, when the OS refuses the signal (EPERM)", async () => {
      const realKill = process.kill;
      const proc = spawn([process.execPath, SLEEPER, String(HELD_MS)]);
      try {
        process.kill = ((target: number, signal?: string | number) => {
          if (target === -proc.pid) {
            throw Object.assign(new Error("kill EPERM"), { code: "EPERM", syscall: "kill" });
          }
          return realKill.call(process, target, signal);
        }) as typeof process.kill;
        assert.equal(proc.kill("SIGTERM"), false);
      } finally {
        process.kill = realKill;
        proc.kill("SIGKILL");
        await proc.exited;
      }
    });

    test("kill answers false, without throwing, for a real group of only zombies", {
      skip: process.platform === "darwin" ? false : "only macOS refuses a zombie-only group",
    }, async () => {
      const proc = spawn(["/bin/sh", "-c", "exit 0"]);
      // Block the event loop so the runtime cannot reap the exited leader: its group then holds
      // only a zombie, and macOS answers EPERM. Capped, so a slow machine fails instead of hanging.
      const until = Date.now() + waitMs();
      let answer = "alive";
      while (answer === "alive" && Date.now() < until) {
        try {
          process.kill(-proc.pid, 0);
        } catch (e) {
          answer = String((e as { code?: unknown }).code);
        }
      }
      assert.equal(answer, "EPERM", "the group never held only a zombie");
      assert.equal(proc.kill("SIGTERM"), false);
      assert.equal((await proc.exited).code, 0);
    });

    test("kill reaches everything in the process group", async () => {
      const lines: string[] = [];
      let ready: () => void = () => {};
      const started = new Promise<void>((r) => {
        ready = r;
      });
      const proc = spawn([process.execPath, SLEEPER, String(HELD_MS), "grandchild"], {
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
