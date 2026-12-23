/**
 * `POST /v0/import` answers every hostile target with a refusal that names its cause, never a 500
 * (the verifier's DEBT-13 r6 p1-refusals probe, kept as tests, on the made-up lab and a temp home).
 */
import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe } from "node:test";
import { enginePaths } from "../../src/client/index.ts";
import { test } from "../helpers/spawning.ts";
import { type ImportHome, importHome } from "./import-home.ts";

let h: ImportHome;
beforeEach(() => {
  h = importHome();
});
afterEach(() => h.done());

const t = (path: string) => join(h.tmp, path);

/**
 * Imports into `to` (with `mode` set on `folder` meanwhile); expects a 422 matching `message`, and
 * no journal row written.
 */
async function refused(to: string, message: RegExp, folder?: { path: string; mode: number }) {
  if (folder) chmodSync(folder.path, folder.mode);
  try {
    const r = await h.engine()("import", { from: h.lab, to });
    assert.equal(r.status, 422, JSON.stringify(r.body));
    assert.equal(r.body.error, "validation");
    assert.match(String(r.body.message), message);
  } finally {
    if (folder) chmodSync(folder.path, 0o700);
  }
  assert.equal(h.journalRows("hashmap"), 0);
}

describe("POST /v0/import refuses a hostile target by name", () => {
  test("a dangling symlink, or one two folders above the target", async () => {
    symlinkSync(t("nowhere"), t("dangling"));
    await refused(t("dangling"), /dangling is a symlink that leads nowhere/);
    await refused(join(t("dangling"), "a", "b"), /dangling is a symlink that leads nowhere/);
  });

  test("a symlink loop as the target or above it", async () => {
    symlinkSync(t("loopB"), t("loopA"));
    symlinkSync(t("loopA"), t("loopB"));
    await refused(t("loopA"), /loopA is a symlink that leads nowhere/);
    await refused(join(t("loopA"), "film"), /loopA is a symlink that leads nowhere/);
  });

  test("a regular file as the target", async () => {
    writeFileSync(t("afile"), "x");
    await refused(t("afile"), /afile already exists and is not an empty folder/);
  });

  test("a target under a folder it cannot write, naming that folder", async () => {
    mkdirSync(t("rofolder"));
    await refused(join(t("rofolder"), "film"), /rofolder cannot be written \(EACCES\)/, {
      path: t("rofolder"),
      mode: 0o500,
    });
    assert.equal(existsSync(join(t("rofolder"), "film")), false);
  });

  test("an empty target folder it cannot list, naming that folder", async () => {
    mkdirSync(t("emptynoread"));
    await refused(t("emptynoread"), /emptynoread cannot be listed \(EACCES\)/, {
      path: t("emptynoread"),
      mode: 0o300,
    });
  });

  test("a name too long for the volume", async () => {
    await refused(t("x".repeat(300)), /cannot be searched \(ENAMETOOLONG\)/);
  });

  test("still imports into a plain new folder", async () => {
    const r = await h.engine()("import", { from: h.lab, to: t("films/clean") });
    assert.equal(r.status, 200, JSON.stringify(r.body));
  });
});

describe("POST /v0/import refuses a registry it cannot use, naming the file", () => {
  const states: [string, (registry: string) => void, RegExp][] = [
    ["is not JSON", (f) => writeFileSync(f, "{nope"), /cannot be read/],
    ["is a folder", (f) => mkdirSync(f), /cannot be read: EISDIR/],
    ["is JSON null", (f) => writeFileSync(f, "null"), /has no films list/],
    ["has films that is not a list", (f) => writeFileSync(f, '{"films":{}}'), /has no films list/],
    [
      "holds a null entry",
      (f) => writeFileSync(f, '{"films":[null]}'),
      /has a bad entry, films\[0\]/,
    ],
    [
      "holds a dir that is a number",
      (f) => writeFileSync(f, '{"films":[{"dir":5}]}'),
      /has a bad entry/,
    ],
  ];
  for (const [name, plant, message] of states) {
    test(`a registry that ${name}`, async () => {
      const registry = enginePaths(h.home).registry;
      plant(registry);
      await refused(t("films/r"), new RegExp(`film registry .*films\\.json ${message.source}`));
      assert.equal(existsSync(t("films/r")), false);
    });
  }

  test("a registry it may not read", async () => {
    const registry = enginePaths(h.home).registry;
    writeFileSync(registry, '{"films":[]}');
    chmodSync(registry, 0o000);
    try {
      await refused(t("films/r"), /film registry .*films\.json cannot be read: EACCES/);
    } finally {
      chmodSync(registry, 0o600);
    }
  });
});
