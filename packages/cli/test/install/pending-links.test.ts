/**
 * `.fv/pending` is a write and delete path too: a symbolic link anywhere on it is refused before the
 * first write, so nothing lands or disappears outside the install (T9 verifier round 4, N1).
 */
import assert from "node:assert/strict";
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { install, uninstall, update } from "../../src/commands/install/run.ts";
import { Refusal } from "../../src/commands/install/scope.ts";
import { removeAt } from "../../src/commands/install/sync.ts";
import { test } from "../spawning.ts";
import { framevise, homeOf, type Rig, snapshot, withRig } from "./helpers.ts";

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
  // A folder gets the skills of `steps/`, a user's own settings had the earlier ones.
  for (const skills of ["steps/skills", "skills"]) {
    appendFileSync(join(rig.source, skills, "fv-directing/SKILL.md"), "\nrelease 2\n");
  }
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
    await install(rig.ctx, { host: "claude", scope: "user", answers: {} });
    appendFileSync(join(rig.home, ".claude/agents/fv-director.md"), "owner's own note\n");
    mkdirSync(join(rig.project, ".fv"));
    symlinkSync(rig.home, join(rig.project, ".fv/pending"));
    const home = homeOf(rig);
    const run = await framevise(rig, ["install", "--host", "claude", "--json"]);
    assert.equal(run.code, 3, run.stdout);
    assert.match((run.json as { message: string }).message, /symbolic link/);
    assert.deepEqual(homeOf(rig), home);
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

test("D1: a link at .fv/pending/.claude/skills is refused before update writes", () =>
  withRig(async (rig) => {
    const away = outside(rig);
    await install(rig.ctx, { host: "claude", scope: "project", answers: {} });
    editedAndReleased(rig, join(rig.project, SKILL));
    mkdirSync(join(rig.project, ".fv/pending/.claude"), { recursive: true });
    symlinkSync(away, join(rig.project, ".fv/pending/.claude/skills"));
    await refusedUntouched(rig, away, () => update(rig.ctx, "project"));
  }));

test("D2: a pending file that is itself a link to an outside file is never deleted through", () =>
  withRig(async (rig) => {
    const away = outside(rig);
    await install(rig.ctx, { host: "claude", scope: "project", answers: {} });
    writeFileSync(join(away, "victim.md"), "victim\n");
    mkdirSync(join(rig.project, ".fv/pending/.claude/skills/fv-directing"), { recursive: true });
    symlinkSync(join(away, "victim.md"), join(rig.project, ".fv/pending", SKILL));
    await install(rig.ctx, { host: "claude", scope: "project", answers: {} }).catch((e: unknown) =>
      assert.ok(e instanceof Refusal),
    );
    assert.equal(readFileSync(join(away, "victim.md"), "utf8"), "victim\n");
  }));

test("D3: .fv/pending/.opencode linked outside: an OpenCode install refuses", () =>
  withRig(async (rig) => {
    const away = outside(rig);
    mkdirSync(join(away, "agents"));
    writeFileSync(join(away, "agents/fv-director.md"), "victim\n");
    mkdirSync(join(rig.project, ".fv/pending"), { recursive: true });
    symlinkSync(away, join(rig.project, ".fv/pending/.opencode"));
    await refusedUntouched(rig, away, () =>
      install(rig.ctx, { host: "opencode", scope: "project", answers: {} }),
    );
  }));

test("D4: user scope, ~/.fv/pending/claude linked outside: update refuses", () =>
  withRig(async (rig) => {
    const away = outside(rig);
    await install(rig.ctx, { host: "claude", scope: "user", answers: {} });
    editedAndReleased(rig, join(rig.home, ".claude/skills/fv-directing/SKILL.md"));
    mkdirSync(join(rig.home, ".fv/pending"), { recursive: true });
    symlinkSync(away, join(rig.home, ".fv/pending/claude"));
    await refusedUntouched(rig, away, () => update(rig.ctx, "user"));
  }));

test("D5: uninstall through a linked .fv/pending refuses and keeps both sides", () =>
  withRig(async (rig) => {
    const away = outside(rig);
    await install(rig.ctx, { host: "claude", scope: "project", answers: {} });
    mkdirSync(join(away, ".claude/agents"), { recursive: true });
    writeFileSync(join(away, ".claude/agents/fv-director.md"), "victim\n");
    symlinkSync(away, join(rig.project, ".fv/pending"));
    await refusedUntouched(rig, away, () => uninstall(rig.ctx, "project"));
  }));

test("W1: .fv/pending swapped for a link while update asks: nothing lands outside", () =>
  withRig(async (rig) => {
    const away = outside(rig);
    await install(rig.ctx, { host: "claude", scope: "project", answers: {} });
    editedAndReleased(rig, join(rig.project, SKILL));
    appendFileSync(join(rig.project, ".claude/agents/fv-director.md"), "\nowner edit\n");
    appendFileSync(join(rig.source, "steps/agents/fv-director.md"), "\nrelease 2\n");
    let asked = 0;
    rig.ctx.ask = async () => {
      if (asked++ === 0) {
        renameSync(join(rig.project, ".fv/pending"), join(rig.root, "moved"));
        symlinkSync(away, join(rig.project, ".fv/pending"));
      }
      return false;
    };
    await assert.rejects(update(rig.ctx, "project"), Refusal);
    assert.deepEqual(snapshot(away), {});
  }));

test("S1, S2: removeAt refuses a file outside its root, even when the root is a name prefix", () =>
  withRig((rig) => {
    mkdirSync(join(rig.root, "project2"));
    writeFileSync(join(rig.root, "project2/x"), "v\n");
    assert.throws(() => removeAt(join(rig.root, "project2/x"), rig.project), /is outside/);
    assert.ok(existsSync(join(rig.root, "project2/x")));
    mkdirSync(join(rig.root, "pro"));
    mkdirSync(join(rig.project, "a"));
    writeFileSync(join(rig.project, "a/b"), "v\n");
    assert.throws(() => removeAt(join(rig.project, "a/b"), join(rig.root, "pro")), /is outside/);
    assert.ok(existsSync(join(rig.project, "a/b")));
  }));

test("removeAt works through a root that is itself a link, and leaves the link", () =>
  withRig((rig) => {
    const away = outside(rig);
    mkdirSync(join(away, "agents"));
    writeFileSync(join(away, "agents/fv-director.md"), "ours\n");
    writeFileSync(join(away, "CLAUDE.md"), "mine\n");
    symlinkSync(away, join(rig.home, ".claude"));
    const root = join(rig.home, ".claude");
    removeAt(join(root, "agents/fv-director.md"), root, rig.home);
    assert.deepEqual(snapshot(away), { "CLAUDE.md": "mine\n" });
    assert.ok(existsSync(root));
  }));

test("removeAt prunes above its root only up to stop, and never through a link", () =>
  withRig((rig) => {
    const away = outside(rig);
    mkdirSync(join(away, "opencode/agents"), { recursive: true });
    writeFileSync(join(away, "opencode/agents/fv-director.md"), "ours\n");
    symlinkSync(away, join(rig.home, "linked"));
    const root = join(rig.home, "linked/opencode");
    removeAt(join(root, "agents/fv-director.md"), root, rig.home);
    assert.deepEqual(snapshot(away), { "opencode/": "" }, "the folder behind the link stays");
    mkdirSync(join(rig.home, ".config/opencode/agents"), { recursive: true });
    writeFileSync(join(rig.home, ".config/opencode/agents/fv-director.md"), "ours\n");
    removeAt(
      join(rig.home, ".config/opencode/agents/fv-director.md"),
      join(rig.home, ".config/opencode"),
      rig.home,
    );
    assert.equal(existsSync(join(rig.home, ".config")), false);
    assert.ok(existsSync(rig.home));
  }));
