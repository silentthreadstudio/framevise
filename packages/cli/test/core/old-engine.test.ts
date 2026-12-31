/** An engine that runs from before framevise was updated is replaced, but never while it works. */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type ServerResponse } from "node:http";
import { join } from "node:path";
import { enginePaths, writeRegistry } from "@framevise/engine/client";
import { PROTOCOL } from "@framevise/spec";
import { test } from "../spawning.ts";
import { framevise, SLUG, STARTING, toy, withRig } from "./helpers.ts";

const lockOf = (home: string) =>
  JSON.parse(readFileSync(enginePaths(home).lock, "utf8")) as { pid: number; code: string };
/** As if the engine on `home` had been started before an update. */
const age = (home: string) =>
  writeFileSync(enginePaths(home).lock, JSON.stringify({ ...lockOf(home), code: "source old" }));
const lives = (pid: number) => {
  try {
    return process.kill(pid, 0);
  } catch {
    return false;
  }
};

test("commands that find an engine of other code start the right one, once, on their home", () =>
  withRig(async ({ film, home }) => {
    const status = () => framevise(["status", "--json"], film, home);
    assert.equal((await status()).stderr.replace(STARTING, ""), "");
    const first = lockOf(home);
    assert.equal((await status()).stderr, "");
    assert.deepEqual(lockOf(home), first);

    await withRig(async (other) => {
      await framevise(["status"], other.film, other.home);
      age(home);
      const both = await Promise.all([status(), status()]);
      assert.deepEqual(
        both.map(({ code }) => code),
        [0, 0],
      );
      assert.equal(
        both
          .map(({ stderr }) => stderr)
          .join("")
          .match(/is started anew/g)?.length,
        1,
      );
      const now = lockOf(home);
      assert.equal(now.code, first.code);
      assert.equal(lives(first.pid), false);
      assert.equal(lives(lockOf(other.home).pid), true);
    });
  }));

const CLIP = { id: "j1", kind: "clip", status: "running" };
/** Runs a command where an engine of other code has these jobs and tools; what it said. */
const besideOld = (jobs: object[], tools: object[], says: RegExp) =>
  withRig(async ({ root, film }) => {
    const home = join(root, "h");
    mkdirSync(home);
    writeRegistry([{ dir: film, definition: toy() }], home);
    const old = spawn(process.execPath, ["-e", "setTimeout(() => {}, 60000)"], { stdio: "ignore" });
    const answers: Record<string, unknown> = {
      "/v0/info": { protocol: PROTOCOL, version: "0.0.0", pid: old.pid },
      "/v0/status": { film: SLUG, mode: "film", stage: null, gates: [], jobs, notes: [] },
      "/v0/tools": { tools },
    };
    const engine = createServer((request, reply) => {
      reply.end(JSON.stringify(answers[request.url ?? ""] ?? {}));
    });
    await new Promise<void>((ready) => {
      engine.listen(enginePaths(home).socket, () => ready());
    });
    writeFileSync(enginePaths(home).lock, JSON.stringify({ pid: old.pid }));
    try {
      const { code, stderr } = await framevise(["status"], film, home);
      assert.equal(code, 0, stderr);
      assert.match(stderr, says);
      assert.equal(old.signalCode, null);
    } finally {
      old.kill("SIGKILL");
      engine.close();
    }
  });

test("an engine that is making something stays, and the command says what to wait for", () =>
  besideOld([CLIP], [], /still runs as it was before.*toy \(clip\)/));

test("an engine that installs a tool stays until it is there", () => {
  const uv = { id: "uv", name: "uv", state: "installing" };
  const ready = { id: "ffmpeg", name: "FFmpeg", state: "ready" };
  return besideOld([], [ready, uv], /still runs as it was before.*: uv \(install\)\./);
});

const HALF = { "content-type": "application/json", "content-length": "100" };
for (const [how, cut] of [
  ["before it answers", (_: ServerResponse) => {}],
  ["in the middle of its answer", (to: ServerResponse) => to.writeHead(200, HALF).write("{")],
] as const) {
  test(`an engine that ends ${how} is no fault of the command, which starts one`, () =>
    withRig(async ({ root, film }) => {
      const home = join(root, "h");
      mkdirSync(home);
      writeRegistry([{ dir: film, definition: toy() }], home);
      const { socket, lock } = enginePaths(home);
      const engine = createServer((request, reply) => {
        if (request.url === "/v0/info") {
          return reply.end(JSON.stringify({ protocol: PROTOCOL, version: "0.0.0", pid: 1 }));
        }
        cut(reply);
        rmSync(socket, { force: true });
        rmSync(lock, { force: true });
        setTimeout(() => {
          engine.close();
          engine.closeAllConnections();
        }, 50);
      });
      await new Promise<void>((ready) => {
        engine.listen(socket, () => ready());
      });
      writeFileSync(lock, JSON.stringify({ pid: 1, code: "source old" }));
      const { code, stderr } = await framevise(["status"], film, home);
      assert.equal(code, 0, stderr);
    }));
}
