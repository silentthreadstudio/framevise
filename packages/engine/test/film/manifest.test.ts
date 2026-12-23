/**
 * The lab's manifest lines coerced into v0 `Asset` rows (AC7 subset), and the append-only ledger.
 * The lines here are shaped like the hash map's (comfy-cloud stills, local music takes) but made
 * up for the test; the real ten are checked by the local-only hash map suite.
 */
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, test } from "node:test";
import { Asset } from "@framevise/spec";
import { appendAssets, assetIdOf, labAsset, readManifest } from "../../src/manifest/index.ts";
import { RefusalError } from "../../src/process/index.ts";

const SHA = "a".repeat(64);
const file = (path: string) => [{ path, sha256: SHA }];

const comfy = {
  backend: "comfy-cloud",
  workflow: "pipelines/comfy/t2i.json",
  prompt: "four coats on hangers",
  refs: [],
  seed: 7319,
  size: "1920x768",
  ok: true,
  files: ["/lab/art/coats.png"],
  time: "2026-12-18T21:10:21",
};
const take = {
  backend: "music-model-1.5 (local, MLX, macOS)",
  model: "music-model turbo",
  licence: "MIT",
  cue: "take",
  settings: { bpm: 96 },
  seed: 101,
  cost_usd: 0,
  files: ["/lab/music/takes/seed101.wav"],
  time: "2026-12-18T23:00:00Z",
};

describe("labAsset", () => {
  test("a comfy-cloud still with no credits in manifest.jsonl is imported as 0 and says so", () => {
    const a = labAsset({ raw: comfy, line: 2, id: "art-coats", files: file("art/coats.png") });
    assert.ok(Asset.safeParse(a).success);
    assert.equal(a.kind, "image");
    assert.equal(a.capability, "image");
    assert.equal(a.provider, "comfy-cloud");
    assert.equal(a.tool, "comfyui");
    assert.deepEqual(a.cost, { credits: 0, provider: "comfy-cloud" });
    assert.match(a.source?.note ?? "", /line 2.*manifest\.jsonl records no credits.*imported as 0/);
    assert.match(a.source?.note ?? "", /notes\.md:100 has a credits counter reading/);
    assert.deepEqual(a.params, { workflow: "pipelines/comfy/t2i.json", size: "1920x768" });
  });

  test("a local take keeps its model, seed, dollar cost and licence", () => {
    const a = labAsset({ raw: take, line: 3, id: "music-take", files: file("sound/take.wav") });
    assert.equal(a.kind, "audio");
    assert.equal(a.capability, "music");
    assert.equal(a.provider, "music-model-1-5");
    assert.equal(a.tool, "music-model-1.5");
    assert.equal(a.seed, 101);
    assert.deepEqual(a.cost, { credits: 0, usd: 0 });
    assert.deepEqual(a.licence, { id: "MIT", commercial: "yes" });
    assert.equal(a.made.at, "2026-12-18T23:00:00Z");
  });

  test("a local edit's audio is an effect when its id says so, else music", () => {
    const raw = { ...take, backend: "local edit (ffmpeg + numpy)", model: undefined };
    const at = (id: string) => labAsset({ raw, line: 4, id, files: file(`${id}.wav`) });
    assert.deepEqual(
      ["sound-sfx-slide", "beats-b1-open-audio-tick", "sound-music-track"].map((id) => {
        const a = at(id);
        return [a.capability, a.provider];
      }),
      [
        ["sfx", "local-edit"],
        ["sfx", "local-edit"],
        ["music", "local-edit"],
      ],
    );
  });

  test("credits written as prose are read as their number", () => {
    const raw = { ...comfy, credits: "about 35, unverified" };
    const a = labAsset({ raw, line: 1, id: "x", files: file("x.png") });
    assert.equal(a.cost.credits, 35);
    assert.match(a.source?.note ?? "", /read from the lab's text/);
  });

  test("a lab time with no offset is read as local time and given one", () => {
    const a = labAsset({ raw: comfy, line: 2, id: "x", files: file("x.png") });
    assert.equal(a.made.at, new Date("2026-12-18T21:10:21").toISOString());
    assert.match(a.source?.note ?? "", /had no offset/);
  });

  test("a line with no time is refused, naming the line", () => {
    const raw = { ...comfy, time: undefined };
    assert.throws(
      () => labAsset({ raw, line: 7, id: "x", files: file("x.png") }),
      (e: unknown) => e instanceof RefusalError && /line 7/.test(e.message),
    );
  });

  test("an asset id is the film path without its extension, separators as hyphens", () => {
    assert.equal(assetIdOf("sound/music/takes/seed101.wav"), "sound-music-takes-seed101");
    assert.equal(assetIdOf("art/Queue Front.png"), "art-queue-front");
  });
});

describe("the manifest ledger", () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "fv-manifest-"));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  const asset = (id: string) => labAsset({ raw: take, line: 1, id, files: file("t.wav") });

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
