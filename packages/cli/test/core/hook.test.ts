/**
 * `framevise hook stop`, the Claude Code Stop hook, through a real engine: it exits 2 (Claude's
 * "block the stop") only while a gate of the film is pending, and 0 in every other case.
 */
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { describe } from "node:test";
import { enginePaths } from "@framevise/engine/client";
import { test } from "../spawning.ts";
import { framevise, SLUG, withRig } from "./helpers.ts";

const RESEARCH = `${SLUG}.research`;

/** What Claude Code sends a Stop hook on stdin. */
function stopInput(active: boolean): string {
  return JSON.stringify({
    session_id: "s1",
    transcript_path: "/tmp/t.jsonl",
    cwd: "/tmp",
    hook_event_name: "Stop",
    stop_hook_active: active,
  });
}

describe("framevise hook stop", () => {
  test("lets the stop through when no gate is pending", () =>
    withRig(async ({ home, film }) => {
      const run = await framevise(["hook", "stop"], film, home, stopInput(false));
      assert.equal(run.code, 0, run.stdout);
      assert.deepEqual(run.json, {});
    }));

  test("blocks the stop while a gate is pending, naming the wait, until it is decided", () =>
    withRig(async ({ home, film }) => {
      const run = (...args: string[]) => framevise([...args, "--json"], film, home);
      assert.equal((await run("submit", "research")).code, 0);
      assert.equal((await run("gate", "open", "research")).code, 0);

      const blocked = await framevise(["hook", "stop"], film, home, stopInput(false));
      assert.equal(blocked.code, 2, blocked.stdout);
      assert.match(blocked.stderr, new RegExp(`framevise gate wait ${RESEARCH} --json`));

      assert.equal((await run("gate", "decide", RESEARCH, "approve")).code, 0);
      const after = await framevise(["hook", "stop"], film, home, stopInput(false));
      assert.equal(after.code, 0, after.stderr);
    }));

  test("still blocks on a pending gate when stdin is not JSON", () =>
    withRig(async ({ home, film }) => {
      await framevise(["submit", "research"], film, home);
      await framevise(["gate", "open", "research"], film, home);
      const run = await framevise(["hook", "stop"], film, home, "not json");
      assert.equal(run.code, 2, run.stdout);
    }));

  test("lets the stop through when Claude is already continuing because of the hook", () =>
    withRig(async ({ home, film }) => {
      await framevise(["submit", "research"], film, home);
      await framevise(["gate", "open", "research"], film, home);
      const run = await framevise(["hook", "stop"], film, home, stopInput(true));
      assert.equal(run.code, 0, run.stderr);
    }));

  test("lets the stop through outside any film, starting no engine", () =>
    withRig(async ({ root, home }) => {
      const run = await framevise(["hook", "stop"], root, home, stopInput(false));
      assert.equal(run.code, 0, run.stderr);
      assert.equal(existsSync(enginePaths(home).lock), false);
    }));

  test("lets the stop through for a --film folder with no film.json, starting no engine", () =>
    withRig(async ({ root, home }) => {
      const nope = join(root, "nope");
      const run = await framevise(["hook", "stop", "--film", nope], root, home, stopInput(false));
      assert.equal(run.code, 0, run.stderr);
      assert.equal(existsSync(enginePaths(home).lock), false);
    }));

  test("lets the stop through when the engine cannot be reached", () =>
    withRig(async ({ root, film }) => {
      const tooLong = join(root, "h".repeat(120));
      const run = await framevise(["hook", "stop"], film, tooLong, stopInput(false));
      assert.equal(run.code, 0, run.stderr);
    }));
});
