/** The real `framevise install|update|uninstall` binary: flags, JSON and exit codes (plan § 4.1). */
import assert from "node:assert/strict";
import { appendFileSync } from "node:fs";
import { join } from "node:path";
import { install } from "../../src/commands/install/run.ts";
import { test } from "../spawning.ts";
import { framevise, homeOf, hostAt, readJson, snapshot, withRig } from "./helpers.ts";

test("install, --check (0, then 4 naming the path), update and uninstall end to end", () =>
  withRig(async (rig) => {
    const installed = await framevise(rig, ["install", "--host", "claude", "--json"]);
    assert.equal(installed.code, 0, installed.stdout);
    assert.equal((installed.json as { cli: string }).cli, "framevise");
    assert.equal((await framevise(rig, ["install", "--check", "--json"])).code, 0);

    appendFileSync(join(rig.project, ".claude/agents/fv-director.md"), "Mine.\n");
    const drift = await framevise(rig, ["install", "--check", "--json"]);
    assert.equal(drift.code, 4);
    assert.deepEqual(drift.json, {
      ok: false,
      drift: [{ host: "claude", path: ".claude/agents/fv-director.md", state: "edited" }],
    });

    assert.equal((await framevise(rig, ["update", "--json"])).code, 0);
    const removed = await framevise(rig, ["uninstall", "--json"]);
    assert.equal(removed.code, 0);
    assert.deepEqual(
      Object.keys(snapshot(rig.project)),
      [".claude/", ".claude/agents/", ".claude/agents/fv-director.md"],
      "only the edited file stays",
    );
  }));

test("--scope user is refused with what to do instead, and uninstall still takes it", () =>
  withRig(async (rig) => {
    const before = homeOf(rig);
    await install(rig.ctx, { host: "claude", scope: "user", answers: {} });
    const old = homeOf(rig);
    for (const args of [
      ["install", "--host", "claude"],
      ["install", "--host", "claude", "--new"],
      ["install", "--check"],
      ["update"],
    ]) {
      const run = await framevise(rig, [...args, "--scope", "user", "--json"]);
      assert.equal(run.code, 3, `${args.join(" ")}: ${run.stdout}`);
      assert.equal(
        (run.json as { message: string }).message,
        "Set up a folder for your films: `framevise install --host claude`.",
      );
    }
    assert.deepEqual(snapshot(rig.project), {});
    assert.deepEqual(homeOf(rig), old);

    const removed = await framevise(rig, ["uninstall", "--scope", "user", "--json"]);
    assert.equal(removed.code, 0, removed.stdout);
    assert.deepEqual(homeOf(rig), before);
  }));

test("an OpenCode below the floor exits 3 with a message naming both versions", () =>
  withRig(async (rig) => {
    hostAt(rig, "opencode", "2.5.0");
    const run = await framevise(rig, ["install", "--host", "opencode", "--json"]);
    assert.equal(run.code, 3);
    assert.deepEqual(Object.keys(run.json as object), ["error", "message"]);
    assert.match(
      (run.json as { message: string }).message,
      /OpenCode 2\.5\.0 is older than 2\.6\.4/,
    );
    assert.deepEqual(snapshot(rig.project), {});
  }));

test("usage errors exit 2 and write nothing", () =>
  withRig(async (rig) => {
    for (const args of [
      ["install"],
      ["install", "--host", "cursor"],
      ["install", "--host", "claude", "--scope", "machine"],
      ["install", "--host", "claude", "--model", "anthropic/claude-sonnet-4-5"],
      ["install", "--host", "opencode", "--model", "sonnet"],
      ["install", "--host", "opencode", "--stop-hook"],
      ["install", "--host", "opencode", "--no-stop-hook"],
      ["install", "--host", "claude", "--permissions", "--no-permissions"],
      ["install", "--host", "claude", "--stop-hook", "--no-stop-hook"],
      ["install", "--host", "claude", "--model", "opus", "--no-model"],
      ["install", "--host", "claude", "extra"],
      ["update", "now"],
      ["uninstall", "--host", "nope"],
    ]) {
      const run = await framevise(rig, [...args, "--json"]);
      assert.equal(run.code, 2, `${args.join(" ")}: ${run.stdout}`);
    }
    assert.deepEqual(snapshot(rig.project), {});
  }));

test("a full claude- model id is accepted for Claude Code", () =>
  withRig(async (rig) => {
    const run = await framevise(rig, [
      "install",
      "--host",
      "claude",
      "--model",
      "claude-opus-4-1",
      "--json",
    ]);
    assert.equal(run.code, 0, run.stdout);
  }));

test("update with nothing installed exits 3", () =>
  withRig(async (rig) => {
    assert.equal((await framevise(rig, ["update", "--json"])).code, 3);
  }));

test("a flag left out on a second install keeps the saved answer", () =>
  withRig(async (rig) => {
    const first = [
      "install",
      "--host",
      "claude",
      "--model",
      "opus",
      "--stop-hook",
      "--no-permissions",
    ];
    assert.equal((await framevise(rig, [...first, "--json"])).code, 0);
    const before = snapshot(rig.project);
    const again = await framevise(rig, ["install", "--host", "claude", "--json"]);
    assert.equal(again.code, 0, again.stdout);
    assert.deepEqual((again.json as { changes: unknown[] }).changes, []);
    assert.deepEqual(snapshot(rig.project), before);
    assert.deepEqual(
      (readJson(join(rig.project, ".fv/profile.json")) as { hosts: unknown }).hosts,
      {
        claude: { permissions: false, stopHook: true, model: "opus" },
      },
    );
  }));

test("--permissions, --no-stop-hook and --no-model reset the saved answers", () =>
  withRig(async (rig) => {
    const first = [
      "install",
      "--host",
      "claude",
      "--model",
      "opus",
      "--stop-hook",
      "--no-permissions",
    ];
    assert.equal((await framevise(rig, [...first, "--json"])).code, 0);
    const reset = ["install", "--host", "claude", "--permissions", "--no-stop-hook", "--no-model"];
    const run = await framevise(rig, [...reset, "--json"]);
    assert.equal(run.code, 0, run.stdout);
    assert.deepEqual(
      (readJson(join(rig.project, ".fv/profile.json")) as { hosts: unknown }).hosts,
      { claude: { permissions: true, stopHook: false } },
    );
  }));
