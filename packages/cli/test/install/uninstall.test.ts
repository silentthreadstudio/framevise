/** `framevise uninstall`: removes exactly what was recorded and leaves the project as it was. */
import assert from "node:assert/strict";
import { appendFileSync, existsSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { plannedPointer } from "@framevise/hosts";
import { InstallRecord } from "@framevise/spec";
import { check, install, uninstall, update } from "../../src/commands/install/run.ts";
import { test } from "../spawning.ts";
import { type Rig, read, readJson, snapshot, withRig } from "./helpers.ts";

const answers = {
  claude: { permissions: true, stopHook: true, model: "sonnet" },
  opencode: { permissions: true },
} as const;

for (const host of ["claude", "opencode"] as const) {
  test(`uninstall leaves a fresh project exactly as before ${host} was installed`, () =>
    withRig(async ({ ctx, project }) => {
      const before = snapshot(project);
      await install(ctx, { host, scope: "project", answers: answers[host] });
      assert.notDeepEqual(snapshot(project), before);
      await uninstall(ctx, "project");
      assert.deepEqual(snapshot(project), before);
    }));
}

test("uninstall restores the user's own config files byte for byte", () =>
  withRig(async ({ ctx, project }) => {
    mkdirSync(join(project, ".claude"));
    const settings = {
      model: "opus",
      permissions: { allow: ["Read"], deny: [] },
      hooks: { Stop: [{ hooks: [{ type: "command", command: "say done" }] }] },
    };
    writeFileSync(join(project, ".claude/settings.json"), `${JSON.stringify(settings, null, 2)}\n`);
    writeFileSync(
      join(project, "opencode.jsonc"),
      `${JSON.stringify({ instructions: ["docs/style.md"], theme: "dark" }, null, 2)}\n`,
    );
    writeFileSync(join(project, "AGENTS.md"), "# Mine\n");
    const before = snapshot(project);
    await install(ctx, { host: "claude", scope: "project", answers: answers.claude });
    await install(ctx, { host: "opencode", scope: "project", answers: answers.opencode });
    assert.equal(read(join(project, "AGENTS.md")), "# Mine\n");
    await uninstall(ctx, "project");
    assert.deepEqual(snapshot(project), before);
  }));

test("uninstall after an update with a pending file removes the pending file too", () =>
  withRig(async (rig) => {
    const before = snapshot(rig.project);
    await install(rig.ctx, { host: "claude", scope: "project", answers: answers.claude });
    appendFileSync(join(rig.source, "steps/skills/fv-directing/SKILL.md"), "\nMore.\n");
    const loop = join(rig.project, ".claude/skills/fv-directing/SKILL.md");
    const original = read(loop);
    appendFileSync(loop, "Mine.\n");
    await update(rig.ctx, "project");
    assert.ok(existsSync(join(rig.project, ".fv/pending")));
    writeFileSync(loop, original);
    await uninstall(rig.ctx, "project");
    assert.deepEqual(snapshot(rig.project), before);
  }));

const DIRECTOR = "agents/fv-director.md";

for (const scope of ["project", "user"] as const) {
  for (const terminal of [false, true]) {
    const where = terminal ? "at a terminal" : "without one";
    test(`${scope}: an edited Director is taken away ${where}, and his text is kept`, () =>
      withRig(async (rig) => {
        for (const [host, own] of [
          ["claude", ".claude"],
          ["opencode", scope === "user" ? ".config/opencode" : ".opencode"],
        ] as const) {
          const base = scope === "user" ? rig.home : rig.project;
          await install(rig.ctx, { host, scope, answers: {} });
          const page = join(base, own, DIRECTOR);
          appendFileSync(page, "Mine.\n");
          const text = read(page);
          const ask = async () => assert.fail("nothing is asked");
          const { kept } = await uninstall({ ...rig.ctx, ...(terminal ? { ask } : {}) }, scope);
          const copy = `.fv/kept/${host}/${DIRECTOR}`;
          assert.deepEqual(
            kept.map((one) => one.copy),
            [copy],
          );
          assert.equal(read(join(base, copy)), text);
          // Nothing else is left, so no host finds a page or a hook of framevise.
          const files = Object.keys(snapshot(base)).filter((path) => !path.endsWith("/"));
          assert.deepEqual(files, [copy]);
          rmSync(join(base, ".fv"), { recursive: true });
        }
      }));
  }
}

test("a hook that was edited goes too, and the user's own beside it stays", () =>
  withRig(async (rig) => {
    await install(rig.ctx, { host: "claude", scope: "project", answers: answers.claude });
    const file = join(rig.project, ".claude/settings.json");
    const settings = readJson(file) as { hooks: Record<string, { hooks: object[] }[]> };
    const mine = { type: "command", command: "say done" };
    for (const entry of settings.hooks.Stop ?? [])
      Object.assign(entry.hooks[0] ?? {}, { timeout: 5 });
    settings.hooks.Stop?.[0]?.hooks.push(mine);
    writeFileSync(file, JSON.stringify(settings));
    await uninstall(rig.ctx, "project");
    assert.deepEqual(readJson(file), { hooks: { Stop: [{ hooks: [mine] }] } });
    assert.deepEqual(Object.keys(snapshot(rig.project)), [".claude/", ".claude/settings.json"]);
  }));

test("a second removal keeps the text of the first one too", () =>
  withRig(async (rig) => {
    const removed = async (words: string) => {
      await install(rig.ctx, { host: "claude", scope: "project", answers: {} });
      appendFileSync(join(rig.project, ".claude", DIRECTOR), words);
      return (await uninstall(rig.ctx, "project")).kept[0]?.copy ?? "";
    };
    const first = await removed("One.\n");
    const second = await removed("Two.\n");
    assert.equal(second, ".fv/kept/claude/agents/fv-director-2.md");
    assert.match(read(join(rig.project, first)), /One\.\n$/);
    assert.match(read(join(rig.project, second)), /Two\.\n$/);
    assert.equal(await removed("Two.\n"), second, "the same text is not kept twice");
  }));

test("a link where the text would be kept is refused, and nothing is removed", () =>
  withRig(async (rig) => {
    await install(rig.ctx, { host: "claude", scope: "project", answers: {} });
    appendFileSync(join(rig.project, ".claude", DIRECTOR), "Mine.\n");
    symlinkSync(rig.home, join(rig.project, ".fv/kept"));
    const before = snapshot(rig.project);
    await assert.rejects(uninstall(rig.ctx, "project"), /symbolic link/);
    assert.deepEqual(snapshot(rig.project), before);
    assert.deepEqual(snapshot(rig.home), {});
  }));

test("uninstall reports no unmerge for a config file deleted by hand, and writes none", () =>
  withRig(async ({ ctx, project }) => {
    await install(ctx, { host: "claude", scope: "project", answers: answers.claude });
    rmSync(join(project, ".claude/settings.json"));
    const result = await uninstall(ctx, "project");
    assert.deepEqual(
      result.changes.filter((c) => c.action === "unmerge"),
      [],
    );
    assert.equal(existsSync(join(project, ".claude/settings.json")), false);
    assert.deepEqual(snapshot(project), {});
  }));

test("uninstall reports only the unmerges of elements still in the config file", () =>
  withRig(async ({ ctx, project }) => {
    await install(ctx, { host: "claude", scope: "project", answers: answers.claude });
    const file = join(project, ".claude/settings.json");
    const settings = readJson(file) as { permissions: { allow: string[] } };
    const { merged = [] } =
      InstallRecord.parse(readJson(join(project, ".fv/install.json"))).hosts.claude ?? {};
    const hooks = merged.map((m) => plannedPointer(m.pointer)).filter((p) => !p.includes("allow"));
    settings.permissions.allow = ["Bash(fv:*)"];
    writeFileSync(file, JSON.stringify(settings));
    const result = await uninstall(ctx, "project");
    assert.deepEqual(
      result.changes.filter((c) => c.action === "unmerge").map((c) => c.pointer),
      [...hooks, "/permissions/allow"],
      "one allow rule left of two, and all else",
    );
  }));

test("--host uninstalls one host and keeps the other", () =>
  withRig(async ({ ctx, project }) => {
    await install(ctx, { host: "claude", scope: "project", answers: answers.claude });
    await install(ctx, { host: "opencode", scope: "project", answers: answers.opencode });
    await uninstall(ctx, "project", "opencode");
    assert.equal(existsSync(join(project, ".opencode")), false);
    assert.equal(existsSync(join(project, "opencode.jsonc")), false);
    assert.ok(existsSync(join(project, ".claude/agents/fv-director.md")));
    const record = InstallRecord.parse(readJson(join(project, ".fv/install.json")));
    assert.deepEqual(Object.keys(record.hosts), ["claude"]);
    assert.deepEqual(
      Object.keys((readJson(join(project, ".fv/profile.json")) as { hosts: object }).hosts),
      ["claude"],
    );
  }));

test("--scope user uninstalls from the temp HOME, ~/.config included when install made it", () =>
  withRig(async ({ ctx, home }) => {
    const before = snapshot(home);
    await install(ctx, { host: "claude", scope: "user", answers: answers.claude });
    await install(ctx, { host: "opencode", scope: "user", answers: answers.opencode });
    await uninstall(ctx, "user");
    assert.deepEqual(snapshot(home), before);
  }));

test("a ~/.config that was there before install stays, even empty", () =>
  withRig(async ({ ctx, home }) => {
    mkdirSync(join(home, ".config"));
    const before = snapshot(home);
    await install(ctx, { host: "opencode", scope: "user", answers: answers.opencode });
    await uninstall(ctx, "user");
    assert.deepEqual(snapshot(home), before);
  }));

test("uninstall finds the OpenCode folder recorded at install, after XDG_CONFIG_HOME moved", () =>
  withRig(async (rig) => {
    const first = join(rig.root, "xdg-first");
    const later = join(rig.root, "xdg-later");
    const at = (xdg: string) => ({ ...rig.ctx, env: { ...rig.ctx.env, XDG_CONFIG_HOME: xdg } });
    await install(at(first), { host: "opencode", scope: "user", answers: answers.opencode });
    appendFileSync(join(rig.source, "steps/skills/fv-look/SKILL.md"), "\nRelease 2.\n");
    assert.equal(check(at(later), { scope: "user", answers: {} }).ok, false, "stale, not missing");
    assert.deepEqual(
      check(at(later), { scope: "user", answers: {} }).drift.map((d) => [d.path, d.state]),
      [["skills/fv-look/SKILL.md", "stale"]],
    );
    await update(at(later), "user");
    assert.match(read(join(first, "opencode/skills/fv-look/SKILL.md")), /Release 2\./);
    await uninstall(at(later), "user");
    assert.equal(existsSync(first), false, "the first folder, which install created, is gone");
    assert.equal(existsSync(later), false, "nothing was written to the new one");
  }));

test("check, update and uninstall find Claude Code under CLAUDE_CONFIG_DIR", () =>
  withRig(async (rig) => {
    const dir = join(rig.root, "claude-work");
    const ctx = { ...rig.ctx, env: { ...rig.ctx.env, CLAUDE_CONFIG_DIR: dir } };
    const home = snapshot(rig.home);
    await install(ctx, { host: "claude", scope: "user", answers: answers.claude });
    assert.equal(check(ctx, { scope: "user", answers: {} }).ok, true);
    appendFileSync(join(rig.source, "steps/skills/fv-look/SKILL.md"), "\nRelease 2.\n");
    assert.deepEqual(
      check(ctx, { scope: "user", answers: {} }).drift.map((d) => [d.path, d.state]),
      [["skills/fv-look/SKILL.md", "stale"]],
    );
    await update(ctx, "user");
    assert.match(read(join(dir, "skills/fv-look/SKILL.md")), /Release 2\./);
    assert.equal(existsSync(join(rig.home, ".claude")), false, "nothing went to ~/.claude");
    await uninstall(ctx, "user");
    assert.equal(existsSync(dir), false, "the folder install created is gone");
    assert.deepEqual(snapshot(rig.home), home);
  }));

/** The rig's context with CLAUDE_CONFIG_DIR set to `dir`. */
const claudeAt = (rig: Rig, dir: string) => ({
  ...rig.ctx,
  env: { ...rig.ctx.env, CLAUDE_CONFIG_DIR: dir },
});

test("a relative CLAUDE_CONFIG_DIR set after install blocks no check, update or uninstall", () =>
  withRig(async (rig) => {
    const dir = join(rig.root, "claude-work");
    await install(claudeAt(rig, dir), { host: "claude", scope: "user", answers: answers.claude });
    const rel = claudeAt(rig, "rel");
    assert.equal(check(rel, { scope: "user", answers: {} }).ok, true);
    appendFileSync(join(rig.source, "steps/skills/fv-look/SKILL.md"), "\nRelease 2.\n");
    await update(rel, "user");
    assert.match(read(join(dir, "skills/fv-look/SKILL.md")), /Release 2\./);
    await uninstall(rel, "user");
    assert.equal(existsSync(dir), false, "the recorded folder is gone");
    assert.equal(existsSync(join(rig.project, "rel")), false);
  }));

test("uninstall finds the Claude Code folder recorded at install, after CLAUDE_CONFIG_DIR is set", () =>
  withRig(async (rig) => {
    await install(rig.ctx, { host: "claude", scope: "user", answers: answers.claude });
    const later = join(rig.root, "claude-later");
    const ctx = claudeAt(rig, later);
    appendFileSync(join(rig.source, "steps/skills/fv-look/SKILL.md"), "\nRelease 2.\n");
    assert.deepEqual(
      check(ctx, { scope: "user", answers: {} }).drift.map((d) => [d.path, d.state]),
      [["skills/fv-look/SKILL.md", "stale"]],
    );
    await update(ctx, "user");
    assert.match(read(join(rig.home, ".claude/skills/fv-look/SKILL.md")), /Release 2\./);
    await uninstall(ctx, "user");
    assert.equal(existsSync(join(rig.home, ".claude")), false, "~/.claude, which install made");
    assert.equal(existsSync(later), false, "nothing was written to the new one");
  }));

test("a Claude Code record without its folder means ~/.claude, whatever CLAUDE_CONFIG_DIR says", () =>
  withRig(async (rig) => {
    await install(rig.ctx, { host: "claude", scope: "user", answers: answers.claude });
    const file = join(rig.home, ".fv/install.json");
    const record = InstallRecord.parse(readJson(file));
    const { root: _root, created: _created, ...claude } = record.hosts.claude ?? assert.fail();
    writeFileSync(file, JSON.stringify({ ...record, hosts: { claude } }));
    const later = join(rig.root, "claude-later");
    const ctx = { ...rig.ctx, env: { ...rig.ctx.env, CLAUDE_CONFIG_DIR: later } };
    appendFileSync(join(rig.source, "steps/skills/fv-look/SKILL.md"), "\nRelease 2.\n");
    await update(ctx, "user");
    assert.match(read(join(rig.home, ".claude/skills/fv-look/SKILL.md")), /Release 2\./);
    await uninstall(ctx, "user");
    assert.equal(existsSync(join(rig.home, ".claude/agents/fv-director.md")), false);
    assert.equal(existsSync(later), false, "no second copy was written");
  }));

test("uninstall with nothing installed changes nothing", () =>
  withRig(async ({ ctx, project }) => {
    const result = await uninstall(ctx, "project");
    assert.deepEqual(result.changes, []);
    assert.deepEqual(snapshot(project), {});
  }));
