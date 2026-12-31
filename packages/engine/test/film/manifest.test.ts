/** The append-only ledger of a film's assets, `manifest.jsonl`. */
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, test } from "node:test";
import { Asset } from "@framevise/spec";
import { appendAssets, readManifest } from "../../src/manifest/index.ts";
import { RefusalError } from "../../src/process/index.ts";

describe("the manifest ledger", () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "fv-manifest-"));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  const asset = (id: string) =>
    Asset.parse({
      id,
      files: [{ path: "t.wav", sha256: "a".repeat(64) }],
      kind: "audio",
      capability: "music",
      provider: "music-model-1-5",
      tool: "music-model-1.5",
      seed: 101,
      cost: { credits: 0, usd: 0 },
      licence: { id: "MIT", commercial: "yes" },
      made: { at: "2026-12-18T23:00:00Z" },
    });

  test("appends one JSON line per asset and reads them back", () => {
    appendAssets(dir, [asset("a"), asset("b")]);
    appendAssets(dir, [asset("c")]);
    assert.equal(readFileSync(join(dir, "manifest.jsonl"), "utf8").split("\n").length, 4);
    assert.deepEqual(
      readManifest(dir).map((a) => a.id),
      ["a", "b", "c"],
    );
  });

  const ids = () => readManifest(dir).map((a) => a.id);
  const held = () => readFileSync(join(dir, "manifest.jsonl"), "utf8");
  const hold = (text: string) => writeFileSync(join(dir, "manifest.jsonl"), text);
  const line = (id: string) => JSON.stringify(asset(id));

  test("starts a new line after a last line saved without its end", () => {
    for (const before of [line("a"), `${line("z")}\r\n${line("a")}`, `${line("a")}\r`]) {
      hold(before);
      appendAssets(dir, [asset("b")]);
      appendAssets(dir, [asset("c")]);
      assert.deepEqual(ids().slice(-3), ["a", "b", "c"]);
      assert.ok(held().startsWith(`${before}\n{`), "the lines there are kept as they were");
    }
  });

  test("adds no empty line to a file that ends its last line, or holds only blank ones", () => {
    for (const before of ["", "\n", "\r\n\r\n", "\n\n", `${line("a")}\r\n`]) {
      hold(before);
      appendAssets(dir, [asset("b")]);
      assert.equal(held(), `${before}${line("b")}\n`);
    }
    hold("  ");
    appendAssets(dir, [asset("b")]);
    assert.equal(held(), `  \n${line("b")}\n`);
  });

  test("refuses to add after half a row, naming its line and changing nothing", () => {
    const before = `${line("a")}\n${line("b").slice(0, 20)}`;
    hold(before);
    assert.throws(() => appendAssets(dir, [asset("c")]), /manifest\.jsonl line 2 is not JSON/);
    assert.equal(held(), before);
  });

  test("refuses an id already in the file, writing nothing", () => {
    appendAssets(dir, [asset("a")]);
    assert.throws(() => appendAssets(dir, [asset("b"), asset("a")]), /already in manifest/);
    assert.deepEqual(
      readManifest(dir).map((a) => a.id),
      ["a"],
    );
  });

  test("refuses a row the schema rejects, writing nothing", () => {
    const bad = { ...asset("a"), cost: { credits: "35" } };
    assert.throws(() => appendAssets(dir, [bad]), RefusalError);
    assert.deepEqual(readManifest(dir), []);
  });
});
