/**
 * User scope where the host's config folder is itself a link (dotfiles): the owner chose that
 * folder, so install, update and uninstall all work through it (T9 recheck round 6, N5 and N7).
 * A link to a missing folder on the way to it is refused before anything is linked or written (N9).
 */
import assert from "node:assert/strict";
import { existsSync, lstatSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { InstallRecord } from "@framevise/spec";
import { install, uninstall, update } from "../../src/commands/install/run.ts";
import { Refusal } from "../../src/commands/install/scope.ts";
import { test } from "../spawning.ts";
import { framevise, type Rig, readJson, snapshot, withRig } from "./helpers.ts";

/** `~/<link>` points at `~/dotfiles/<name>`, which holds the owner's own file. */
function dotfiles(rig: Rig, link: string, name: string): string {
  const real = join(rig.home, "dotfiles", name);
  mkdirSync(real, { recursive: true });
  writeFileSync(join(real, "CLAUDE.md"), "mine\n");
  mkdirSync(join(rig.home, link, ".."), { recursive: true });
  symlinkSync(real, join(rig.home, link));
  return real;
}

for (const [host, link, name] of [
  ["claude", ".claude", "claude"],
  ["opencode", ".config/opencode", "opencode"],
] as const) {
  test(`${host}: install, update past a removed asset and uninstall through a linked ${link}`, () =>
    withRig(async (rig) => {
      const real = dotfiles(rig, link, name);
      await install(rig.ctx, { host, scope: "user", answers: {} });
      const reference = join(real, "skills/fv-directing/references/commands.md");
      assert.ok(existsSync(reference));
      rmSync(join(rig.source, "skills/fv-directing/references/commands.md"));
      const updated = await update(rig.ctx, "user");
      assert.ok(updated.changes.some((c) => c.action === "delete"));
      assert.equal(existsSync(reference), false);
      await uninstall(rig.ctx, "user");
      assert.deepEqual(snapshot(real), { "CLAUDE.md": "mine\n" });
      assert.ok(lstatSync(join(rig.home, link)).isSymbolicLink(), "the owner's link stays");
    }));
}

test("a ~/.claude that was there before install stays after uninstall, even empty", () =>
  withRig(async ({ ctx, home }) => {
    mkdirSync(join(home, ".claude"));
    const before = snapshot(home);
    await install(ctx, { host: "claude", scope: "user", answers: {} });
    await uninstall(ctx, "user");
    assert.deepEqual(snapshot(home), before);
  }));

test("refuses at read time a recorded created folder that is not the root or above it", () =>
  withRig(async (rig) => {
    await install(rig.ctx, { host: "claude", scope: "user", answers: {} });
    const file = join(rig.home, ".fv/install.json");
    const record = InstallRecord.parse(readJson(file));
    const claude = record.hosts.claude;
    assert.ok(claude);
    claude.created = join(rig.root, "elsewhere");
    writeFileSync(file, JSON.stringify(record));
    const before = snapshot(rig.home);
    for (const run of [() => update(rig.ctx, "user"), () => uninstall(rig.ctx, "user")]) {
      await assert.rejects(run, (e: unknown) => e instanceof Refusal && /created/.test(e.message));
    }
    assert.deepEqual(snapshot(rig.home), before);
  }));

/** HOME as framevise sees it: Bun, when it runs the binary, keeps its own cache in `~/Library`. */
const homeOf = (rig: Rig) =>
  Object.fromEntries(Object.entries(snapshot(rig.home)).filter(([k]) => !k.startsWith("Library/")));

test("E6: a dangling ~/.config refuses an OpenCode user install before linking fv (real binary)", () =>
  withRig(async (rig) => {
    symlinkSync(join(rig.home, "dotfiles/nowhere"), join(rig.home, ".config"));
    const before = [homeOf(rig), snapshot(rig.bin)];
    const run = await framevise(rig, [
      "install",
      "--host",
      "opencode",
      "--scope",
      "user",
      "--json",
    ]);
    assert.equal(run.code, 3, run.stdout);
    assert.match(
      (run.json as { message: string }).message,
      /\.config is a link to a missing folder/,
    );
    assert.deepEqual([homeOf(rig), snapshot(rig.bin)], before);
  }));

test("a dangling ~/.claude refuses a Claude user install and writes nothing", () =>
  withRig(async (rig) => {
    symlinkSync(join(rig.home, "dotfiles/claude"), join(rig.home, ".claude"));
    const before = [snapshot(rig.home), snapshot(rig.bin)];
    await assert.rejects(
      install(rig.ctx, { host: "claude", scope: "user", answers: {} }),
      (e: unknown) =>
        e instanceof Refusal && /\.claude is a link to a missing folder/.test(e.message),
    );
    assert.deepEqual([snapshot(rig.home), snapshot(rig.bin)], before);
  }));
