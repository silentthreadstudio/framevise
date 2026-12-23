/** `serve` and a command agree on which engine homes have a socket path the system can reach. */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { describe, test } from "node:test";
import { enginePaths, writeRegistry } from "@framevise/engine/client";
import { framevise, stopEngine, toy, withRig } from "../core/helpers.ts";

const ENGINE = join(import.meta.dirname, "..", "..", "..", "engine", "src", "main.ts");
/** The longest socket path the system connects to, in bytes, its closing NUL left out. */
const LIMIT = process.platform === "linux" ? 107 : 103;

/** The child's events; with two @types/node versions installed, ChildProcess loses them. */
interface ChildEvents {
  once(event: "exit", listener: (code: number | null) => void): void;
}

/** A home under `root`, with accents in its name, whose socket path is `bytes` bytes long. */
function homeOfSocketBytes(root: string, bytes: number): string {
  const start = join(root, "éé");
  const more = bytes - Buffer.byteLength(enginePaths(start).socket);
  assert.ok(more >= 0, `${root} is too long a folder for this test`);
  return `${start}${"h".repeat(more)}`;
}

/** Starts `serve` on `home` and settles once it is ready or has exited. */
function serve(home: string): Promise<{ outcome: "ready" | number; stderr: string }> {
  const child = spawn(process.execPath, [ENGINE, "serve"], {
    env: { ...process.env, FRAMEVISE_HOME: home },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let stderr = "";
  child.stderr?.setEncoding("utf8");
  child.stderr?.on("data", (text: string) => {
    stderr += text;
  });
  return new Promise((resolve) => {
    child.stdout?.once("data", () => resolve({ outcome: "ready", stderr }));
    (child as unknown as ChildEvents).once("exit", (code) =>
      resolve({ outcome: code ?? -1, stderr }),
    );
  });
}

describe("an engine home at the socket path's limit", () => {
  test("is served and reached by a command", { timeout: 60_000 }, () =>
    withRig(async ({ root, film }) => {
      const home = homeOfSocketBytes(root, LIMIT);
      writeRegistry([{ dir: film, definition: toy() }], home);
      try {
        const engine = await serve(home);
        assert.equal(engine.outcome, "ready", engine.stderr);

        const run = await framevise(["status", "--json"], film, home);

        assert.equal(run.code, 0, run.stdout);
      } finally {
        await stopEngine(home);
      }
    }),
  );

  test("one byte over is refused by both with one sentence", { timeout: 60_000 }, () =>
    withRig(async ({ root, film }) => {
      const home = homeOfSocketBytes(root, LIMIT + 1);
      try {
        const engine = await serve(home);
        const run = await framevise(["status", "--json"], film, home);

        assert.equal(engine.outcome, 1, engine.stderr);
        assert.equal(run.code, 5, run.stdout);
        const { message } = run.json as { message: string };
        assert.match(message, /too long.* by 1 byte: set FRAMEVISE_HOME to a shorter folder$/);
        assert.equal(engine.stderr, `framevise engine: ${message}\n`);
        assert.equal(existsSync(enginePaths(home).log), false, "the command started an engine");
      } finally {
        await stopEngine(home);
      }
    }),
  );

  test("a relative FRAMEVISE_HOME is measured as resolved", { timeout: 60_000 }, () =>
    withRig(async ({ film }) => {
      const home = "h".repeat(LIMIT - 20);

      const run = await framevise(["status", "--json"], film, home);

      assert.equal(run.code, 5, run.stdout);
      assert.match((run.json as { message: string }).message, /set FRAMEVISE_HOME/);
      assert.equal(existsSync(join(film, home)), false, "something was started there");
    }),
  );
});
