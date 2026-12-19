/**
 * User scope where the host's config folder is itself a link (dotfiles): the owner chose that
 * folder, so install, update and uninstall all work through it (T9 recheck round 6, N5).
 */
import assert from "node:assert/strict";
import { existsSync, lstatSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { install, uninstall, update } from "../../src/commands/install/run.ts";
import { type Rig, snapshot, withRig } from "./helpers.ts";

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
