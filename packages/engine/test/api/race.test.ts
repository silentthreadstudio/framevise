/**
 * The cold-start race (the verifier's T6 probe, kept as tests), on the runtime running the suite:
 * two engines started at once on one home leave exactly one serving, three clients from cold
 * reach one engine, and a dead engine's lock and socket stop nobody.
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, test } from "node:test";
import { clientOn, connect, enginePaths } from "../../src/client/index.ts";
import { stopEngine, withHome } from "./helpers.ts";

const MAIN = join(import.meta.dirname, "..", "..", "src", "main.ts");
const ROUNDS = 5;

/** The child's events; with two @types/node versions installed, ChildProcess loses them. */
interface ChildEvents {
  once(event: "exit", listener: (code: number | null) => void): void;
}

interface Serve {
  pid: number;
  /** Ready (printed its info line), or the code it exited with. */
  outcome: "ready" | number;
  stderr: string;
  /** Settles once the process has exited. */
  exited: Promise<void>;
}

/** Starts `main.ts serve` on `home` and settles once it is ready or has exited (6 s cap). */
function serve(home: string): Promise<Serve> {
  const child = spawn(process.execPath, [MAIN, "serve"], {
    env: { ...process.env, FRAMEVISE_HOME: home },
    stdio: ["ignore", "pipe", "pipe"],
  });
  const exited = new Promise<number>((resolve) => {
    (child as unknown as ChildEvents).once("exit", (code) => resolve(code ?? -1));
  });
  let stderr = "";
  child.stderr?.setEncoding("utf8");
  child.stderr?.on("data", (text: string) => {
    stderr += text;
  });
  const ready = new Promise<"ready">((resolve) => {
    let out = "";
    child.stdout?.setEncoding("utf8");
    child.stdout?.on("data", (text: string) => {
      out += text;
      if (out.includes("\n")) resolve("ready");
    });
  });
  const cap = new Promise<number>((resolve) => setTimeout(() => resolve(-99), 6_000).unref());
  return Promise.race([ready, exited, cap]).then((outcome) => ({
    pid: child.pid ?? -1,
    outcome,
    get stderr() {
      return stderr;
    },
    exited: exited.then(() => {}),
  }));
}

async function stop(s: Serve): Promise<void> {
  try {
    process.kill(s.pid, "SIGTERM");
  } catch {}
  await s.exited;
}

/** Two serves at once on `home`: exactly one is ready, the other exits 1, and the ready one answers. */
async function pair(home: string): Promise<void> {
  const both = await Promise.all([serve(home), serve(home)]);
  try {
    const ready = both.filter((s) => s.outcome === "ready");
    const refused = both.filter((s) => s.outcome === 1 && /already running/.test(s.stderr));
    assert.equal(
      ready.length,
      1,
      `outcomes ${both.map((s) => s.outcome)}: ${both.map((s) => s.stderr)}`,
    );
    assert.equal(refused.length, 1, `outcomes ${both.map((s) => s.outcome)}`);
    assert.equal((await clientOn(enginePaths(home)).info()).pid, ready[0]?.pid);
  } finally {
    await Promise.all(both.map(stop));
  }
}

describe("engine cold-start race", () => {
  test("two engines started at once on a new home leave one serving", {
    timeout: 60_000,
  }, async () => {
    for (let i = 0; i < ROUNDS; i++) await withHome(({ home }) => pair(home));
  });

  test("three clients started together from cold reach one engine", {
    timeout: 60_000,
  }, async () => {
    for (let i = 0; i < ROUNDS; i++) {
      await withHome(async ({ home }) => {
        const clients = await Promise.all([
          connect({ home }),
          connect({ home }),
          connect({ home }),
        ]);
        const pids = await Promise.all(clients.map(async (c) => (await c.info()).pid));
        assert.equal(new Set(pids).size, 1, `pids ${pids}`);
        const paths = enginePaths(home);
        assert.equal(readFileSync(paths.log, "utf8").trim().split("\n").length, 1);
        assert.equal(existsSync(paths.starting), false);
        await stopEngine(home);
      });
    }
  });

  test("a dead engine's lock and socket do not stop two new ones", {
    timeout: 60_000,
  }, async () => {
    for (let i = 0; i < ROUNDS; i++) {
      await withHome(async ({ home }) => {
        const dead = spawn(process.execPath, ["-e", "0"]);
        await new Promise<void>((resolve) => {
          (dead as unknown as ChildEvents).once("exit", () => resolve());
        });
        const paths = enginePaths(home);
        const lock = { protocol: 0, version: "0.0.0", pid: dead.pid, binary: "x", page: 1 };
        writeFileSync(paths.lock, JSON.stringify(lock));
        writeFileSync(paths.socket, "");
        await pair(home);
      });
    }
  });
});
