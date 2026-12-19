/**
 * `.fv/pending` is a write and delete path too: a symbolic link anywhere on it is refused before the
 * first write, so nothing lands or disappears outside the install (T9 verifier round 4, N1).
 */
import assert from "node:assert/strict";
import { appendFileSync, mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { install, update } from "../../src/commands/install/run.ts";
import { Refusal } from "../../src/commands/install/scope.ts";
import { removeAt } from "../../src/commands/install/sync.ts";
import { framevise, type Rig, snapshot, withRig } from "./helpers.ts";

const SKILL = ".claude/skills/fv-directing/SKILL.md";

/** A folder beside the project and HOME that framevise must never touch. */
function outside(rig: Rig): string {
  const dir = join(rig.root, "outside");
  mkdirSync(dir, { recursive: true });
  return dir;
}

/** The owner edits the installed skill and the next release changes it: update must go pending. */
function editedAndReleased(rig: Rig, installed: string): void {
  appendFileSync(installed, "\nowner edit\n");
  appendFileSync(join(rig.source, "skills/fv-directing/SKILL.md"), "\nrelease 2\n");
}

/** Expects a refusal naming a symbolic link, with the project, HOME and `away` all unchanged. */
async function refusedUntouched(rig: Rig, away: string, run: () => Promise<unknown>) {
  const before = [snapshot(rig.project), snapshot(rig.home), snapshot(away)];
  await assert.rejects(
    run,
    (e: unknown) => e instanceof Refusal && /symbolic link/.test(e.message),
  );
  assert.deepEqual([snapshot(rig.project), snapshot(rig.home), snapshot(away)], before);
}

test("E: .fv/pending linked outside: update refuses and writes nothing there", () =>
  withRig(async (rig) => {
    const away = outside(rig);
    await install(rig.ctx, { host: "claude", scope: "project", answers: {} });
    editedAndReleased(rig, join(rig.project, SKILL));
    symlinkSync(away, join(rig.project, ".fv/pending"));
    await refusedUntouched(rig, away, () => update(rig.ctx, "project"));
  }));

test("F: .fv/pending linked outside: install refuses and deletes nothing there", () =>
  withRig(async (rig) => {
    const away = outside(rig);
    mkdirSync(join(away, ".claude/agents"), { recursive: true });
    writeFileSync(join(away, ".claude/agents/fv-director.md"), "victim\n");
    mkdirSync(join(rig.project, ".fv"));
    symlinkSync(away, join(rig.project, ".fv/pending"));
    await refusedUntouched(rig, away, () =>
      install(rig.ctx, { host: "claude", scope: "project", answers: {} }),
    );
  }));

test("G: a deeper link (.fv/pending/.claude) is refused as well", () =>
  withRig(async (rig) => {
    const away = outside(rig);
    await install(rig.ctx, { host: "claude", scope: "project", answers: {} });
    editedAndReleased(rig, join(rig.project, SKILL));
    mkdirSync(join(rig.project, ".fv/pending"), { recursive: true });
    symlinkSync(away, join(rig.project, ".fv/pending/.claude"));
    await refusedUntouched(rig, away, () => update(rig.ctx, "project"));
  }));

test("H: user scope, ~/.fv/pending linked outside: update refuses", () =>
  withRig(async (rig) => {
    const away = outside(rig);
    await install(rig.ctx, { host: "claude", scope: "user", answers: {} });
    editedAndReleased(rig, join(rig.home, ".claude/skills/fv-directing/SKILL.md"));
    symlinkSync(away, join(rig.home, ".fv/pending"));
    await refusedUntouched(rig, away, () => update(rig.ctx, "user"));
  }));

test("a project shipping .fv/pending -> HOME cannot delete the user-scope install (real binary)", () =>
  withRig(async (rig) => {
    assert.equal(
      (await framevise(rig, ["install", "--host", "claude", "--scope", "user"])).code,
      0,
    );
    appendFileSync(join(rig.home, ".claude/rules/fv-loop.md"), "owner's own note\n");
    mkdirSync(join(rig.project, ".fv"));
    symlinkSync(rig.home, join(rig.project, ".fv/pending"));
    const home = snapshot(rig.home);
    const run = await framevise(rig, ["install", "--host", "claude", "--json"]);
    assert.equal(run.code, 3, run.stdout);
    assert.match((run.json as { message: string }).message, /symbolic link/);
    assert.deepEqual(snapshot(rig.home), home);
  }));

test("removeAt never deletes through a link between its stop folder and the file", () =>
  withRig((rig) => {
    const away = outside(rig);
    mkdirSync(join(away, "agents"));
    writeFileSync(join(away, "agents/fv-director.md"), "victim\n");
    mkdirSync(join(rig.project, ".claude"));
    symlinkSync(away, join(rig.project, ".claude/link"));
    const before = snapshot(away);
    assert.throws(() =>
      removeAt(join(rig.project, ".claude/link/agents/fv-director.md"), rig.project),
    );
    assert.deepEqual(snapshot(away), before);
  }));
