/** `framevise install --check`: names each drifted path and writes nothing (plan § 5.4). */
import assert from "node:assert/strict";
import { appendFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { check, install } from "../../src/commands/install/run.ts";
import { snapshot, withRig } from "./helpers.ts";

const claude = { permissions: true, stopHook: false };
const opencode = { permissions: true };

test("in sync after install", () =>
  withRig(async ({ ctx }) => {
    await install(ctx, { host: "claude", scope: "project", answers: claude });
    await install(ctx, { host: "opencode", scope: "project", answers: opencode });
    assert.deepEqual(check(ctx, { scope: "project", answers: opencode }), { ok: true, drift: [] });
  }));

test("names each path edited by hand, stale against the release, or missing", () =>
  withRig(async (rig) => {
    await install(rig.ctx, { host: "claude", scope: "project", answers: claude });
    await install(rig.ctx, { host: "opencode", scope: "project", answers: opencode });
    appendFileSync(join(rig.project, ".claude/rules/fv-loop.md"), "Mine.\n");
    rmSync(join(rig.project, ".opencode/agents/fv-director.md"));
    appendFileSync(join(rig.source, "skills/fv-directing/references/commands.md"), "\nNew.\n");
    writeFileSync(
      join(rig.project, "opencode.jsonc"),
      '{ "instructions": [".opencode/fv-loop.md"] }',
    );
    const before = snapshot(rig.root);
    const result = check(rig.ctx, { scope: "project", answers: claude });
    assert.equal(result.ok, false);
    assert.deepEqual(result.drift, [
      { host: "claude", path: ".claude/rules/fv-loop.md", state: "edited" },
      {
        host: "claude",
        path: ".claude/skills/fv-directing/references/commands.md",
        state: "stale",
      },
      { host: "opencode", path: ".opencode/agents/fv-director.md", state: "missing" },
      {
        host: "opencode",
        path: ".opencode/skills/fv-directing/references/commands.md",
        state: "stale",
      },
      { host: "opencode", path: "opencode.jsonc", pointer: "/permissions", state: "missing" },
      { host: "opencode", path: "opencode.jsonc", pointer: "/permissions", state: "missing" },
    ]);
    assert.deepEqual(snapshot(rig.root), before, "--check writes nothing");
  }));

test("a host not installed yet is all missing", () =>
  withRig(async ({ ctx }) => {
    const result = check(ctx, { host: "claude", scope: "project", answers: claude });
    assert.equal(result.ok, false);
    assert.ok(result.drift.every((d) => d.state === "missing"));
    assert.ok(result.drift.some((d) => d.path === ".claude/agents/fv-director.md"));
  }));
