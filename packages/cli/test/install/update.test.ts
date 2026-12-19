/** `framevise update`: unedited files follow the release, edited ones wait in .fv/pending (D30). */
import assert from "node:assert/strict";
import { appendFileSync, existsSync, lstatSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { InstallProfile, InstallRecord } from "@framevise/spec";
import { install, update } from "../../src/commands/install/run.ts";
import { Refusal } from "../../src/commands/install/scope.ts";
import { type Rig, read, readJson, script, snapshot, withRig } from "./helpers.ts";

const claude = { permissions: true, stopHook: false };
const REFERENCE = ".claude/skills/fv-directing/references/commands.md";
const EXTRA = ".claude/skills/fv-extra/SKILL.md";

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
  mkdirSync(join(rig.source, "skills/fv-extra"));
  writeFileSync(join(rig.source, "skills/fv-extra/SKILL.md"), extraSkill);
  await install(rig.ctx, { host: "claude", scope: "project", answers: claude });
}

/** The next release: the directing reference changes and `fv-extra` is gone. */
function nextRelease(rig: Rig): void {
  appendFileSync(join(rig.source, "skills/fv-directing/references/commands.md"), "\nNew line.\n");
  rmSync(join(rig.source, "skills/fv-extra"), { recursive: true });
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
    assert.deepEqual(readJson(join(rig.project, ".claude/settings.json")), {
      permissions: { allow: ["Bash(framevise:*)"] },
    });
    const profile = InstallProfile.parse(readJson(join(rig.project, ".fv/profile.json")));
    assert.equal(profile.cli, "framevise");
    const record = InstallRecord.parse(readJson(join(rig.project, ".fv/install.json")));
    assert.deepEqual(
      record.hosts.claude?.merged.map((m) => m.pointer),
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

test("refuses when nothing is installed", () =>
  withRig(async (rig) => {
    await assert.rejects(update(rig.ctx, "project"), Refusal);
    assert.deepEqual(snapshot(rig.project), {});
  }));
