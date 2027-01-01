/**
 * The cold-start race, on the runtime running the suite: two engines started at once on one home
 * leave exactly one serving, three clients from cold reach one engine, and a dead engine's lock and
 * socket stop nobody. A slow first start, with one client that gave up on it or was stopped, still
 * leaves one engine.
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe } from "node:test";
import { clientOn, connect, EngineUnavailableError, enginePaths } from "../../src/client/index.ts";
import { test, until } from "../helpers/spawning.ts";
import { type ChildEvents, reach, serve, stop, stopEngine, withHome } from "./helpers.ts";

const ROUNDS = 5;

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
        const clients = await Promise.all([reach({ home }), reach({ home }), reach({ home })]);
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

describe("an engine that takes long to answer", () => {
  const CLIENT = new URL("../../src/client/index.ts", import.meta.url).href;
  const MAIN = join(import.meta.dirname, "..", "..", "src", "main.ts");

  /** An engine that answers once it is let `go`, and how often it was started. */
  function slow(root: string) {
    const file = join(root, "started");
    const program = join(root, "slow.sh");
    const gone = join(root, "go");
    // It ends with the test's folder, should nobody let it go.
    const held = `until [ -e '${gone}' ]; do [ -d '${root}' ] || exit 1; sleep 0.05; done`;
    const line = `echo one >> '${file}'; ${held}; exec '${process.execPath}' '${MAIN}' serve`;
    writeFileSync(program, `#!/bin/sh\n${line}\n`, { mode: 0o755 });
    const go = () => writeFileSync(gone, "");
    const times = () =>
      existsSync(file) ? readFileSync(file, "utf8").trim().split("\n").length : 0;
    return { engine: [program], times, go };
  }

  /** Another program that connects, as a command beside the app is one. */
  function command(home: string, engine: string[]) {
    const code =
      `import { connect } from ${JSON.stringify(CLIENT)};\n` +
      `const engine = await connect(${JSON.stringify({ home, engine })});\n` +
      "console.log((await engine.info()).pid);";
    const child = spawn(process.execPath, ["--input-type=module", "-e", code], {
      stdio: ["ignore", "pipe", "inherit"],
    });
    let said = "";
    child.stdout?.on("data", (text) => {
      said += text;
    });
    const ended = new Promise<string>((resolve) => {
      (child as unknown as ChildEvents).once("exit", () => resolve(said.trim()));
    });
    return { child, ended };
  }

  test("is started once by a command and the app together", () =>
    withHome(async ({ root, home }) => {
      const { engine, times, go } = slow(root);
      let told = 0;
      const [pid, app] = await Promise.all([
        command(home, engine).ended,
        reach({
          ...{ home, engine, onOther: () => {} },
          onSlow: () => {
            told++;
            go();
          },
        }),
      ]);
      assert.equal(pid, `${(await app.info()).pid}`);
      assert.equal(times(), 1);
      assert.equal(told, 1);
    }));

  test("is not started again after a client that gave up on it", () =>
    withHome(async ({ root, home }) => {
      const { engine, times, go } = slow(root);
      await assert.rejects(connect({ home, engine, startTimeoutMs: 300 }), EngineUnavailableError);
      // Let go only once it was waited for.
      await reach({ home, engine, onSlow: go });
      assert.equal(times(), 1);
    }));

  test("is not started again after a command that was stopped", () =>
    withHome(async ({ root, home }) => {
      const { engine, times, go } = slow(root);
      const { child, ended } = command(home, engine);
      await until(() => times() === 1, "the command started the engine");
      child.kill("SIGKILL");
      await ended;
      await reach({ home, engine, onSlow: go });
      assert.equal(times(), 1);
    }));

  test("is started at once where the one that began it is gone", () =>
    withHome(async ({ root, home }) => {
      const { engine, times, go } = slow(root);
      const dead = spawn(process.execPath, ["-e", "0"]);
      await new Promise<void>((resolve) => {
        (dead as unknown as ChildEvents).once("exit", () => resolve());
      });
      writeFileSync(enginePaths(home).starting, `${dead.pid}`);
      go();
      // One that waited for the dead one would wait for longer than `reach` may take.
      await reach({ home, engine });
      assert.equal(times(), 1);
    }));
});
