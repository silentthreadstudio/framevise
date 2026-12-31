/** What `framevise` alone opens, in which folder, and where a new film then goes. All on a temp HOME. */
import assert from "node:assert/strict";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Host } from "@framevise/spec";
import { choose, noteFolder } from "../../src/commands/install/folders.ts";
import { install } from "../../src/commands/install/run.ts";
import { Refusal } from "../../src/commands/install/scope.ts";
import { opening, options } from "../../src/commands/start/opening.ts";
import { framevise, type Rig, withRig } from "../install/helpers.ts";
import { test } from "../spawning.ts";

const engineOf = (rig: Rig) => join(rig.root, "engine");
const from = (rig: Rig, cwd = rig.project) => ({
  ...{ cwd, home: rig.home, env: rig.ctx.env, engine: engineOf(rig) },
});

/** Sets framevise's own folder up as `install --scope folder` does. */
async function ownFolder(rig: Rig, host: Host): Promise<string> {
  const project = join(rig.home, "Framevise");
  await install({ ...rig.ctx, project }, { host, scope: "project", answers: {} });
  noteFolder(engineOf(rig), project);
  choose(engineOf(rig), { folder: project });
  return project;
}

const refusal = (pattern: RegExp) => (e: unknown) =>
  e instanceof Refusal && pattern.test(e.message);

test("from anywhere it opens in framevise's own folder, with the Director and the message", () =>
  withRig(async (rig) => {
    const own = await ownFolder(rig, "claude");
    assert.deepEqual(options(from(rig)), ["claude"]);
    const { program, args, cwd } = opening(from(rig), "claude", "a film about bees");
    assert.equal(program, join(rig.bin, "claude"));
    assert.equal(cwd, own);
    assert.deepEqual(args, ["--agent", "fv-director", "--", "a film about bees"]);
  }));

test("a folder that is set up comes before all others, also from deep inside it", () =>
  withRig(async (rig) => {
    await ownFolder(rig, "claude");
    await install(rig.ctx, { host: "claude", scope: "user", answers: {} });
    await install(rig.ctx, { host: "claude", scope: "project", answers: {} });
    const deep = join(rig.project, "a", "b");
    mkdirSync(deep, { recursive: true });
    const { args, cwd } = opening(from(rig, deep), "claude", "");
    assert.deepEqual([args, cwd], [["--agent", "fv-director"], rig.project]);
  }));

test("for all projects it opens where it is typed, with the allow rules for that start alone", () =>
  withRig(async (rig) => {
    for (const host of ["claude", "opencode"] as const) {
      await install(rig.ctx, { host, scope: "user", answers: {} });
    }
    assert.deepEqual(options(from(rig)), ["claude", "opencode"]);
    const claude = opening(from(rig), "claude", "");
    assert.equal(claude.cwd, rig.project);
    assert.deepEqual(claude.args.slice(0, 3), ["--agent", "fv-director", "--settings"]);
    assert.deepEqual(JSON.parse(claude.args[3] ?? ""), {
      permissions: {
        allow: ["Bash(framevise:*)", "Bash(fv:*)"],
        additionalDirectories: [join(rig.home, "Framevise")],
      },
    });

    const his = { permissions: [{ action: "shell", resource: "*", effect: "ask" }], theme: "x" };
    const env = { ...rig.ctx.env, OPENCODE_CONFIG_CONTENT: JSON.stringify(his) };
    const opencode = opening({ ...from(rig), env }, "opencode", "");
    assert.deepEqual([opencode.args, opencode.cwd], [["--standalone"], rig.project]);
    assert.deepEqual(JSON.parse(opencode.env.OPENCODE_CONFIG_CONTENT ?? ""), {
      ...{ theme: "x", default_agent: "fv-director" },
      permissions: [
        ...his.permissions,
        { action: "shell", resource: "framevise *", effect: "allow" },
        { action: "shell", resource: "fv *", effect: "allow" },
      ],
    });
  }));

test("who declined the allow rules gets none at a start either", () =>
  withRig(async (rig) => {
    await install(rig.ctx, { host: "claude", scope: "user", answers: { permissions: false } });
    const { args } = opening(from(rig), "claude", "");
    assert.deepEqual(JSON.parse(args[3] ?? "").permissions.allow, []);
  }));

test("a first message is not given to OpenCode, whose own agent would take it", () =>
  withRig(async (rig) => {
    await ownFolder(rig, "opencode");
    assert.throws(() => opening(from(rig), "opencode", "bees"), refusal(/without words/));
  }));

test("it says the one thing to do where no program is there, or the Director is not", () =>
  withRig(async (rig) => {
    assert.throws(
      () => options(from(rig)),
      refusal(/framevise install --host claude --scope folder/),
    );
    await ownFolder(rig, "claude");
    assert.throws(() => options(from(rig), "opencode"), refusal(/not set up for OpenCode/));
    for (const host of ["claude", "opencode"]) rmSync(join(rig.bin, host));
    assert.throws(() => options(from(rig)), refusal(/^install Claude Code \(https:.* or OpenCode/));
  }));

test("not at a terminal it opens nothing: the list, or a refusal of the words", () =>
  withRig(async (rig) => {
    writeFileSync(join(rig.bin, "claude"), "#!/bin/sh\necho opened\n");
    const list = await framevise(rig, []);
    assert.equal(list.code, 0);
    assert.ok((list.json as { commands: object }).commands);
    assert.equal((await framevise(rig, ["a film about bees"])).code, 2);
    const started = await framevise(rig, ["start", "--with", "claude", "--json"]);
    assert.equal(started.code, 3, started.stdout);
    assert.doesNotMatch(started.stdout, /opened/);
  }));
