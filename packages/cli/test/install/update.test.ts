/** `framevise update`: unedited files follow the release, edited ones wait in .fv/pending. */
import assert from "node:assert/strict";
import {
  appendFileSync,
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { sha256 } from "@framevise/hosts";
import { InstallProfile, InstallRecord } from "@framevise/spec";
import { check, install, uninstall, update } from "../../src/commands/install/run.ts";
import { Refusal } from "../../src/commands/install/scope.ts";
import { test } from "../spawning.ts";
import { type Rig, read, readJson, script, snapshot, withRig } from "./helpers.ts";

const claude = { permissions: true, stopHook: false };
const REFERENCE = ".claude/skills/fv-directing/references/team.md";
const EXTRA = ".claude/skills/fv-extra/SKILL.md";

interface Settings {
  agent?: string;
  permissions?: { allow: string[] };
}

const extraSkill = `---
name: fv-extra
description: An extra skill this release removes.
metadata:
  version: 0.1.0
---

Extra.
`;

/** Installs Claude Code from a source that also ships `fv-extra`. */
async function installed(rig: Rig): Promise<void> {
  mkdirSync(join(rig.source, "steps/skills/fv-extra"));
  writeFileSync(join(rig.source, "steps/skills/fv-extra/SKILL.md"), extraSkill);
  await install(rig.ctx, { host: "claude", scope: "project", answers: claude });
}

/** The next release: the directing reference changes and `fv-extra` is gone. */
function nextRelease(rig: Rig): void {
  appendFileSync(join(rig.source, "steps/skills/fv-directing/references/team.md"), "\nNew line.\n");
  rmSync(join(rig.source, "steps/skills/fv-extra"), { recursive: true });
}

const recorded = (rig: Rig, path: string) =>
  InstallRecord.parse(readJson(join(rig.project, ".fv/install.json"))).hosts.claude?.files.find(
    (f) => f.path === path,
  );

test("replaces an unedited file and deletes a removed asset left unedited", () =>
  withRig(async (rig) => {
    await installed(rig);
    nextRelease(rig);
    const result = await update(rig.ctx, "project");
    assert.match(read(join(rig.project, REFERENCE)), /New line\./);
    assert.equal(existsSync(join(rig.project, EXTRA)), false);
    assert.equal(existsSync(join(rig.project, ".claude/skills/fv-extra")), false);
    assert.deepEqual(
      result.changes.map((c) => [c.path, c.action]),
      [
        [REFERENCE, "replace"],
        [EXTRA, "delete"],
      ],
    );
    assert.equal(recorded(rig, EXTRA), undefined);
    assert.deepEqual(result.kept, []);
  }));

test("keeps an edited file, puts the new version in .fv/pending/<path> and lists it", () =>
  withRig(async (rig) => {
    await installed(rig);
    appendFileSync(join(rig.project, REFERENCE), "\nMy note.\n");
    const before = recorded(rig, REFERENCE);
    nextRelease(rig);
    const result = await update(rig.ctx, "project");
    const mine = read(join(rig.project, REFERENCE));
    assert.match(mine, /My note\./);
    assert.doesNotMatch(mine, /New line\./);
    const pending = join(rig.project, ".fv/pending", REFERENCE);
    assert.match(read(pending), /New line\./);
    assert.deepEqual(result.kept, [
      {
        host: "claude",
        path: REFERENCE,
        pending: `.fv/pending/${REFERENCE}`,
        why: "edited by hand; this release's version waits in pending",
      },
    ]);
    assert.deepEqual(recorded(rig, REFERENCE), before, "the record keeps the old hash");
  }));

test("asks about an edited file, and replaces it when the owner says yes", () =>
  withRig(async (rig) => {
    await installed(rig);
    appendFileSync(join(rig.project, REFERENCE), "\nMy note.\n");
    nextRelease(rig);
    const questions: string[] = [];
    const ctx = {
      ...rig.ctx,
      ask: async (q: string) => {
        questions.push(q);
        return true;
      },
    };
    await update(ctx, "project");
    assert.equal(questions.length, 1);
    assert.match(questions[0] ?? "", new RegExp(`${REFERENCE}.*\\.fv/pending/${REFERENCE}`));
    assert.match(read(join(rig.project, REFERENCE)), /New line\./);
    assert.equal(existsSync(join(rig.project, ".fv/pending")), false);
    assert.equal((await update(ctx, "project")).changes.length, 0);
  }));

test("the question shows the lines that differ with two around: mine -, the release's +", () =>
  withRig(async (rig) => {
    await installed(rig);
    const last = read(join(rig.project, REFERENCE)).trimEnd().split("\n").at(-1);
    appendFileSync(join(rig.project, REFERENCE), "\nMy note.\n");
    nextRelease(rig);
    const questions: string[] = [];
    const ctx = {
      ...rig.ctx,
      ask: async (q: string) => {
        questions.push(q);
        return false;
      },
    };
    await update(ctx, "project");
    const lines = (questions[0] ?? "").split("\n");
    assert.deepEqual(lines.slice(1), [
      "…",
      `  ${last}`,
      "  ",
      "- My note.",
      "+ New line.",
      "  ",
      "Replace your copy with it? [y/N] ",
    ]);
  }));

test("two changes far apart show as two runs with … between them", () =>
  withRig(async (rig) => {
    await installed(rig);
    const file = join(rig.project, REFERENCE);
    writeFileSync(file, `Mine.\n${read(file)}`);
    nextRelease(rig);
    const questions: string[] = [];
    const ctx = {
      ...rig.ctx,
      ask: async (q: string) => {
        questions.push(q);
        return false;
      },
    };
    await update(ctx, "project");
    const lines = (questions[0] ?? "").split("\n").slice(1, -1);
    assert.equal(lines[0], "- Mine.");
    assert.deepEqual(
      lines.map((l) => (l === "…" ? "…" : l.slice(0, 2).trim() || " ")),
      ["-", " ", " ", "…", " ", " ", "+", "+"],
    );
  }));

test("the question escapes control characters in the diff, a tab excepted", () =>
  withRig(async (rig) => {
    await installed(rig);
    appendFileSync(join(rig.project, REFERENCE), "\n\u001b[31mRED\u202e\tcol\r\n");
    nextRelease(rig);
    const questions: string[] = [];
    const ctx = {
      ...rig.ctx,
      ask: async (q: string) => {
        questions.push(q);
        return false;
      },
    };
    await update(ctx, "project");
    const question = questions[0] ?? "";
    assert.ok(question.includes("- \\u001b[31mRED\\u202e\tcol\\u000d"), question);
    for (const raw of ["\u001b", "\r", "\u202e"]) assert.ok(!question.includes(raw), "escaped");
  }));

test("keeps a removed asset the owner edited, and says so", () =>
  withRig(async (rig) => {
    await installed(rig);
    appendFileSync(join(rig.project, EXTRA), "Mine.\n");
    nextRelease(rig);
    const result = await update(rig.ctx, "project");
    assert.match(read(join(rig.project, EXTRA)), /Mine\./);
    assert.deepEqual(
      result.kept.map((k) => k.path),
      [EXTRA],
    );
    assert.equal(recorded(rig, EXTRA), undefined, "no longer framevise's");
  }));

test("an edit with nothing new in the release stays as it is, with nothing pending", () =>
  withRig(async (rig) => {
    await installed(rig);
    appendFileSync(join(rig.project, REFERENCE), "\nMy note.\n");
    const before = snapshot(rig.root);
    const result = await update(rig.ctx, "project");
    assert.deepEqual(result.changes, []);
    assert.deepEqual(result.kept, []);
    assert.deepEqual(snapshot(rig.root), before);
  }));

test("takes out our fv link once another fv is on the PATH, and stops allowing fv", () =>
  withRig(async (rig) => {
    await installed(rig);
    assert.ok(lstatSync(join(rig.bin, "fv")).isSymbolicLink());
    const other = join(rig.root, "other");
    mkdirSync(other);
    script(join(other, "fv"), "exit 0");
    const ctx = { ...rig.ctx, env: { PATH: `${rig.bin}:${other}` } };
    const result = await update(ctx, "project");
    assert.equal(existsSync(join(rig.bin, "fv")), false);
    assert.equal(result.cli, "framevise");
    assert.match(result.notes[0] ?? "", /another fv is on the PATH/);
    const settings = readJson(join(rig.project, ".claude/settings.json")) as Settings;
    assert.deepEqual(settings.permissions, { allow: ["Bash(framevise:*)"] });
    const profile = InstallProfile.parse(readJson(join(rig.project, ".fv/profile.json")));
    assert.equal(profile.cli, "framevise");
    const record = InstallRecord.parse(readJson(join(rig.project, ".fv/install.json")));
    assert.deepEqual(
      record.hosts.claude?.merged.map((m) => m.pointer).filter((p) => p.startsWith("/permissions")),
      ["/permissions/allow/0"],
    );
  }));

test("a refused update keeps our fv link, even with another fv on the PATH", () =>
  withRig(async (rig) => {
    await install(rig.ctx, { host: "opencode", scope: "project", answers: { permissions: true } });
    writeFileSync(join(rig.project, "opencode.jsonc"), '{ "theme": "dark", }\n');
    const other = join(rig.root, "other");
    mkdirSync(other);
    script(join(other, "fv"), "exit 0");
    const ctx = { ...rig.ctx, env: { PATH: `${rig.bin}:${other}` } };
    await assert.rejects(update(ctx, "project"), Refusal);
    assert.ok(lstatSync(join(rig.bin, "fv")).isSymbolicLink());
  }));

test("a folder with an earlier set gets the six steps, and keeps what the owner edited", () =>
  withRig(async (rig) => {
    // The set of an earlier framevise: skills that no longer ship.
    const old = join(rig.root, "old");
    cpSync(join(rig.source, "steps"), join(old, "steps"), { recursive: true });
    rmSync(join(old, "steps/skills/fv-intent"), { recursive: true });
    for (const name of ["fv-beat", "fv-concept"]) {
      mkdirSync(join(old, "steps/skills", name));
      const skill = extraSkill.replace("fv-extra", name);
      writeFileSync(join(old, "steps/skills", name, "SKILL.md"), skill);
    }
    const before = { ...rig.ctx, source: old };
    await install(before, { host: "claude", scope: "project", answers: claude });
    const mine = join(rig.project, ".claude/skills/fv-beat/SKILL.md");
    appendFileSync(mine, "Mine.\n");
    assert.equal(check(rig.ctx, { scope: "project", answers: {} }).ok, false);

    const result = await update(rig.ctx, "project");

    assert.ok(existsSync(join(rig.project, ".claude/skills/fv-intent/SKILL.md")));
    assert.equal(existsSync(join(rig.project, ".claude/skills/fv-concept")), false);
    assert.match(read(mine), /Mine\./);
    assert.deepEqual(
      result.kept.map((k) => k.path),
      [".claude/skills/fv-beat/SKILL.md"],
    );
    const settings = readJson(join(rig.project, ".claude/settings.json")) as Settings;
    assert.equal(settings.agent, "fv-director");
    assert.deepEqual(check(rig.ctx, { scope: "project", answers: {} }), { ok: true, drift: [] });
  }));

test("refuses when nothing is installed", () =>
  withRig(async (rig) => {
    await assert.rejects(update(rig.ctx, "project"), Refusal);
    assert.deepEqual(snapshot(rig.project), {});
  }));

/** The caveat earlier releases put in every Claude loop rule, whatever the answers. */
const OLD_CAVEAT =
  "- Claude Code ignores this project's allow rules until the owner trusts the folder, so every\n" +
  "  `framevise` call asks for permission until then. If the owner asks why, say so.\n";

/** Gives an installed loop rule the old caveat, recorded as installed, as an earlier release left it. */
function withOldCaveat(base: string, file: string, path: string): void {
  appendFileSync(file, OLD_CAVEAT);
  const at = join(base, ".fv/install.json");
  const record = InstallRecord.parse(readJson(at));
  const entry = record.hosts.claude?.files.find((f) => f.path === path);
  assert.ok(entry, path);
  entry.sha256 = sha256(read(file));
  writeFileSync(at, `${JSON.stringify(record, null, 2)}\n`);
}

test("update drops the old trust caveat where the allow rules do not wait on trust", () =>
  withRig(async ({ ctx, project }) => {
    const path = ".claude/rules/fv-loop.md";
    const file = join(project, path);
    const answers = { ...claude, permissions: false };
    await install(ctx, { host: "claude", scope: "project", answers });
    withOldCaveat(project, file, path);
    const stale = { host: "claude", path, state: "stale" };
    const drift = () => check(ctx, { scope: "project", answers: {} });
    assert.deepEqual(drift(), { ok: false, drift: [stale] });
    const result = await update(ctx, "project");
    assert.deepEqual(result.changes, [{ host: "claude", path, action: "replace" }]);
    assert.deepEqual(result.notes, []);
    assert.doesNotMatch(read(file), /trust/i);
    assert.deepEqual(drift(), { ok: true, drift: [] });
    const own = readJson(join(project, ".claude/settings.json")) as Settings;
    assert.equal(own.permissions, undefined);
  }));

test("an OpenCode set up before the plugin gets it, and uninstall leaves only the user's files", () =>
  withRig(async (rig) => {
    const config = join(rig.home, ".config/opencode");
    mkdirSync(join(config, "plugins"), { recursive: true });
    writeFileSync(join(config, "plugins/own.js"), "export default {};\n");
    writeFileSync(join(config, "opencode.jsonc"), '// mine\n{ "theme": "x" }\n');
    for (const [scope, folder, at] of [
      ["project", rig.project, join(rig.project, ".opencode")],
      ["user", rig.home, config],
    ] as const) {
      const before = snapshot(folder);
      await install(rig.ctx, { host: "opencode", scope, answers: {} });
      const plugin = join(at, "plugins/fv-plugin.js");
      rmSync(plugin);
      const file = join(folder, ".fv/install.json");
      const record = InstallRecord.parse(readJson(file));
      const host = record.hosts.opencode;
      assert.ok(host);
      host.files = host.files.filter((f) => !f.path.endsWith("fv-plugin.js"));
      writeFileSync(file, JSON.stringify(record));
      assert.equal(existsSync(join(folder, ".claude")), false);

      const { changes } = await update(rig.ctx, scope);
      assert.deepEqual(
        changes.map((c) => c.action),
        ["write"],
      );
      assert.ok(existsSync(plugin));
      await uninstall(rig.ctx, scope);
      assert.deepEqual(snapshot(folder), before);
    }
  }));
