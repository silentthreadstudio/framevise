import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { type InstalledHost, validateInstall } from "@framevise/spec";
import {
  type Action,
  canonicalJson,
  type FileEntry,
  type MergeEntry,
  reconcile,
  sha256,
} from "../src/index.ts";

const file = (path: string, content: string): FileEntry => ({
  kind: "file",
  path,
  content,
  asset: "fv-director",
  version: "1.0.0",
});

const recorded = (path: string, content: string) => ({
  path,
  sha256: sha256(content),
  asset: "fv-director",
  version: "0.9.0",
});

const host = (files: ReturnType<typeof recorded>[], merged: InstalledHost["merged"] = []) => ({
  version: "2.1.353",
  files,
  merged,
});

/** A disk holding exactly these files. */
const disk = (files: Record<string, string>) => (path: string) => files[path];

const types = (actions: Action[]) =>
  actions.map((a) => {
    const path =
      "file" in a ? a.file.path : "recorded" in a && "path" in a.recorded ? a.recorded.path : "";
    return [a.type, ...("reason" in a ? [a.reason] : []), path];
  });

const P = ".claude/agents/fv-director.md";

describe("reconcile files", () => {
  test("a fresh install writes every planned file", () => {
    assert.deepEqual(types(reconcile(undefined, [file(P, "new")], disk({}))), [
      ["write", "new", P],
    ]);
  });

  test("installing twice changes nothing", () => {
    const actions = reconcile(host([recorded(P, "v1")]), [file(P, "v1")], disk({ [P]: "v1" }));
    assert.deepEqual(types(actions), [["unchanged", P]]);
  });

  test("update replaces an unedited file", () => {
    const actions = reconcile(host([recorded(P, "v1")]), [file(P, "v2")], disk({ [P]: "v1" }));
    assert.deepEqual(types(actions), [["write", "stale", P]]);
  });

  test("update keeps a user-edited file and marks the new version pending", () => {
    const actions = reconcile(host([recorded(P, "v1")]), [file(P, "v2")], disk({ [P]: "mine" }));
    assert.deepEqual(types(actions), [["pending", P]]);
  });

  test("an edited file with nothing new upstream is kept as is", () => {
    const actions = reconcile(host([recorded(P, "v1")]), [file(P, "v1")], disk({ [P]: "mine" }));
    assert.deepEqual(types(actions), [["edited", P]]);
  });

  test("a recorded file deleted by hand is written again", () => {
    const actions = reconcile(host([recorded(P, "v1")]), [file(P, "v1")], disk({}));
    assert.deepEqual(types(actions), [["write", "missing", P]]);
  });

  test("a file that is not framevise's is never overwritten", () => {
    const actions = reconcile(undefined, [file(P, "v1")], disk({ [P]: "theirs" }));
    assert.deepEqual(types(actions), [["pending", P]]);
  });

  test("a removed asset is deleted only when unedited", () => {
    const record = host([recorded(P, "v1"), recorded(".claude/agents/fv-old.md", "old")]);
    const actions = reconcile(
      record,
      [],
      disk({ [P]: "v1", ".claude/agents/fv-old.md": "edited" }),
    );
    assert.deepEqual(types(actions), [
      ["delete", P],
      ["orphan-edited", ".claude/agents/fv-old.md"],
    ]);
  });

  test("a recorded file already gone is forgotten", () => {
    assert.deepEqual(types(reconcile(host([recorded(P, "v1")]), [], disk({}))), [["forget", P]]);
  });

  test("paths match after NFC normalisation and case folding", () => {
    const nfd = ".claude/skills/fv-directing/references/cafe\u0301.md";
    const nfc = ".claude/skills/fv-directing/references/CAF\u00e9.md";
    const actions = reconcile(
      host([recorded(nfd, "v1")]),
      [file(nfc, "v1")],
      disk({ [nfc]: "v1" }),
    );
    assert.deepEqual(types(actions), [["unchanged", nfc]]);
  });
});

describe("reconcile merged entries", () => {
  const allow = (value: string): MergeEntry => ({
    kind: "merge",
    file: ".claude/settings.json",
    pointer: "/permissions/allow",
    value,
  });
  const entry = (index: number, value: string) => ({
    file: ".claude/settings.json",
    pointer: `/permissions/allow/${index}`,
    sha256: sha256(canonicalJson(value)),
  });

  test("a new element is merged", () => {
    const actions = reconcile(undefined, [allow("Bash(framevise:*)")], disk({}));
    assert.deepEqual(actions, [{ type: "merge", entry: allow("Bash(framevise:*)") }]);
  });

  test("a recorded element still planned is kept, matched by hash whatever its index", () => {
    const record = host([], [entry(4, "Bash(framevise:*)")]);
    const actions = reconcile(record, [allow("Bash(framevise:*)")], disk({}));
    assert.deepEqual(actions, [
      {
        type: "keep-merge",
        entry: allow("Bash(framevise:*)"),
        recorded: entry(4, "Bash(framevise:*)"),
      },
    ]);
  });

  test("an element no longer planned is taken out, and uninstall takes out all of them", () => {
    const record = host([], [entry(0, "Bash(framevise:*)"), entry(1, "Bash(fv:*)")]);
    assert.deepEqual(
      validateInstall({
        specVersion: 0,
        framevise: "0.1.0",
        scope: "project",
        hosts: { claude: record },
      }),
      [],
    );
    assert.deepEqual(
      reconcile(record, [allow("Bash(framevise:*)")], disk({})).map((a) => a.type),
      ["keep-merge", "unmerge"],
    );
    assert.deepEqual(reconcile(record, [], disk({})), [
      { type: "unmerge", recorded: entry(0, "Bash(framevise:*)") },
      { type: "unmerge", recorded: entry(1, "Bash(fv:*)") },
    ]);
  });
});
