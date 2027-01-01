/**
 * Real engines that lose their home: the first ends by itself, with its jobs and every program it
 * started, and the second engine and its files are left as they are.
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { DEFAULT_HYPERFRAMES_VERSION } from "@framevise/spec";
import { noteFor } from "../../src/api/watch.ts";
import { send } from "../../src/client/http.ts";
import { clientOn, type EnginePaths, enginePaths } from "../../src/client/index.ts";
import { writeRegistry } from "../../src/client/registry.ts";
import { stageGraph } from "../../src/film/stages.ts";
import { openJournal } from "../../src/journal/index.ts";
import { testOver } from "../helpers/limits.ts";
import { test } from "../helpers/spawning.ts";
import { type ChildEvents, type Serve, serve, stop, withHome } from "./helpers.ts";

/** Waits for `done` to answer true, until just before the test's own limit. */
async function until(done: () => boolean, what: string): Promise<void> {
  while (!done()) {
    assert.ok(!testOver()?.aborted, `timed out waiting for ${what}`);
    await sleep(50);
  }
}

const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

/** Which file stands at each of an engine's paths, and what its lock and token hold. */
const files = (paths: EnginePaths) =>
  [paths.socket, paths.token, paths.lock, paths.journal, `${paths.journal}-wal`].map((path) => {
    const at = lstatSync(path, { throwIfNoEntry: false });
    const held = path === paths.lock || path === paths.token ? readFileSync(path, "utf8") : "";
    return `${path} ${at ? at.ino : "missing"} ${held}`;
  });

const lines = (text: string) => text.split("\n").filter((line) => line.includes("stopping:"));

/** A film at the step that draws stills, in `root`, registered in `home`. */
function filmAt(root: string, home: string): string {
  const dir = join(root, "demo");
  const json = (file: string, value: unknown) => {
    mkdirSync(join(dir, file, ".."), { recursive: true });
    writeFileSync(join(dir, file), JSON.stringify(value));
  };
  const box = { x: 0, y: 0, w: 270, h: 480 };
  json("film.json", {
    $schema: "film.v0.json",
    specVersion: 0,
    id: "demo",
    title: "demo",
    fps: 30,
    runners: { hyperframes: DEFAULT_HYPERFRAMES_VERSION },
    formats: {
      "9x16": {
        w: 270,
        h: 480,
        safe: { title: box, action: box, captions: box },
        floors: { textPx: 24, labelCapPx: 24 },
      },
    },
    world: { seed: 0, tokens: {}, text: {} },
    beats: [{ id: "b1", dur: 1, dir: "beats/b1" }],
    sound: {
      mix: { targetLufs: { film: -16, share: -16, short: -14 }, maxDbtp: -2, bed: false },
    },
  });
  const roots = { "9x16": "beats/b1/9x16.html" };
  json("beats/b1/beat.json", { id: "b1", triggers: {}, cues: {}, sfx: [], roots });
  writeFileSync(join(dir, roots["9x16"]), "<html></html>");
  const definition = stageGraph();
  writeRegistry([{ dir, definition }], home);
  mkdirSync(home, { recursive: true });
  const journal = openJournal(enginePaths(home).journal);
  for (const stage of definition.stages) {
    if (stage.id === "styleframes") break;
    journal.appendStage("demo", stage);
    if (!stage.gate) continue;
    const decision = { verdict: "approve" as const, at: "2026-12-21T10:00:00Z" };
    const gate = { gate_id: `demo.${stage.gate}`, stage: stage.id };
    journal.appendGate("demo", { ...gate, status: "decided", decision });
  }
  journal.close();
  return dir;
}

/** A CLI that writes its pid beside itself and draws nothing. */
const HANGS = `
import { writeFileSync } from "node:fs";
import { join } from "node:path";
writeFileSync(join(import.meta.dirname, "job.pid"), String(process.pid));
setTimeout(() => {}, 120000);
`;

describe("an engine whose home is taken", () => {
  test(
    "mid-render, ends its job and programs and leaves the second engine alone",
    {
      timeout: 90_000,
    },
    () =>
      withHome(async ({ root, home }) => {
        assert.ok(home.startsWith(tmpdir()), `not a throwaway home: ${home}`);
        const paths = enginePaths(home);
        const tools = join(root, "tools");
        mkdirSync(tools);
        const cli = join(tools, "hangs.mjs");
        writeFileSync(cli, HANGS);
        const film = filmAt(root, home);
        const first = spawn(
          process.execPath,
          [join(import.meta.dirname, "watched-engine.ts"), cli],
          {
            env: { ...process.env, FRAMEVISE_HOME: home },
            stdio: ["ignore", "pipe", "pipe"],
          },
        );
        let stderr = "";
        first.stderr?.on("data", (text) => {
          stderr += text;
        });
        let code: number | null | undefined;
        (first as unknown as ChildEvents).once("exit", (c) => {
          code = c;
        });
        const pids: number[] = [];
        let second: Serve | undefined;
        try {
          await until(() => existsSync(join(tools, "ready")), `the engine: ${stderr}`);
          const asked = await send(paths.socket, "POST", "/v0/render", {
            film,
            target: "all",
            maxMs: 100,
          });
          assert.equal(asked.status, 200, JSON.stringify(asked.body));
          for (const name of ["job.pid", "other.pid"]) {
            const file = join(tools, name);
            const written = () => existsSync(file) && readFileSync(file, "utf8").trim() !== "";
            await until(written, `${name}: ${stderr}`);
            pids.push(Number(readFileSync(file, "utf8")));
          }
          assert.deepEqual(pids.map(alive), [true, true]);

          rmSync(home, { recursive: true, force: true });
          second = await serve(home);
          assert.equal(second.outcome, "ready", second.stderr);
          const before = files(paths);

          await until(() => code !== undefined, `the first engine to end: ${stderr}`);
          assert.equal(code, 0, stderr);
          assert.equal(lines(stderr).length, 1, stderr);
          assert.match(stderr, /stopping: engine\.sock is .* looks in a row/);
          await until(() => !pids.some(alive), "its programs to end");
          assert.deepEqual(files(paths), before);
          assert.equal((await clientOn(paths).info()).pid, second.pid);
        } finally {
          first.kill("SIGKILL");
          for (const pid of pids) if (alive(pid)) process.kill(pid, "SIGKILL");
          if (second) await stop(second);
          rmSync(noteFor(home), { force: true });
        }
      }),
  );

  test(
    "by an old version writing over its lock, ends and leaves that lock",
    {
      timeout: 90_000,
    },
    () =>
      withHome(async ({ root, home }) => {
        const paths = enginePaths(home);
        const tools = join(root, "tools");
        mkdirSync(tools);
        const cli = join(tools, "hangs.mjs");
        writeFileSync(cli, HANGS);
        const first = spawn(
          process.execPath,
          [join(import.meta.dirname, "watched-engine.ts"), cli],
          {
            env: { ...process.env, FRAMEVISE_HOME: home },
            stdio: "ignore",
          },
        );
        let code: number | null | undefined;
        (first as unknown as ChildEvents).once("exit", (c) => {
          code = c;
        });
        const other = join(tools, "other.pid");
        try {
          await until(() => existsSync(join(tools, "ready")), "the engine");
          writeFileSync(paths.lock, '{"pid":1}\n');
          await until(() => code !== undefined, "the engine to end");
          assert.equal(code, 0);
          assert.equal(readFileSync(paths.lock, "utf8"), '{"pid":1}\n');
          assert.equal(existsSync(paths.socket), false);
        } finally {
          first.kill("SIGKILL");
          const pid = existsSync(other) ? Number(readFileSync(other, "utf8")) : 0;
          if (pid && alive(pid)) process.kill(pid, "SIGKILL");
          // Or the cleanup of this home would read it as a lock and signal that pid.
          rmSync(paths.lock, { force: true });
          rmSync(noteFor(home), { force: true });
        }
      }),
  );

  test(
    "by a file put where the home was, ends with its line and nothing after it",
    {
      timeout: 90_000,
    },
    () =>
      withHome(async ({ root, home }) => {
        const tools = join(root, "tools");
        mkdirSync(tools);
        const cli = join(tools, "hangs.mjs");
        writeFileSync(cli, HANGS);
        const first = spawn(
          process.execPath,
          [join(import.meta.dirname, "watched-engine.ts"), cli],
          {
            env: { ...process.env, FRAMEVISE_HOME: home },
            stdio: ["ignore", "pipe", "pipe"],
          },
        );
        let stderr = "";
        first.stderr?.on("data", (text) => {
          stderr += text;
        });
        let code: number | null | undefined;
        (first as unknown as ChildEvents).once("exit", (c) => {
          code = c;
        });
        const other = join(tools, "other.pid");
        let note = "";
        try {
          await until(() => existsSync(join(tools, "ready")), `the engine: ${stderr}`);
          renameSync(home, join(root, "moved"));
          writeFileSync(home, "not a folder");
          await until(() => code !== undefined, `the engine to end: ${stderr}`);
          assert.equal(code, 0, stderr);
          assert.equal(stderr.trimEnd().split("\n").length, 1, stderr);
          note = /also written to (.*)$/m.exec(stderr)?.[1] ?? "";
          assert.match(readFileSync(note, "utf8"), /stopping: engine\.sock is gone/);
        } finally {
          first.kill("SIGKILL");
          const pid = existsSync(other) ? Number(readFileSync(other, "utf8")) : 0;
          if (pid && alive(pid)) process.kill(pid, "SIGKILL");
          rmSync(noteFor(home), { force: true });
        }
      }),
  );

  // The engine as it ships, at its own pace: a minute of looks.
  test("as it ships, ends a minute after its home is deleted", { timeout: 240_000 }, () =>
    withHome(async ({ home }) => {
      assert.ok(home.startsWith(tmpdir()), `not a throwaway home: ${home}`);
      const paths = enginePaths(home);
      const engines: Serve[] = [];
      const start = async () => {
        const engine = await serve(home);
        engines.push(engine);
        assert.equal(engine.outcome, "ready", engine.stderr);
        return engine;
      };
      try {
        const first = await start();
        const lost = Date.now();
        rmSync(home, { recursive: true, force: true });
        const second = await start();
        const before = files(paths);
        let code: number | undefined;
        void first.exited.then((c) => {
          code = c;
        });

        await until(() => code !== undefined, "the first engine to end");
        // Never sooner: a slow machine only adds to it.
        assert.ok(Date.now() - lost >= 50_000, `it ended after ${Date.now() - lost} ms`);
        assert.equal(code, 0, first.stderr);
        assert.equal(lines(first.stderr).length, 1, first.stderr);
        assert.deepEqual(files(paths), before);
        assert.equal((await clientOn(paths).info()).pid, second.pid);
      } finally {
        await Promise.all(engines.map(stop));
        rmSync(noteFor(home), { force: true });
      }
    }),
  );
});
