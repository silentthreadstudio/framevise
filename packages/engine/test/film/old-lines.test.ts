/**
 * Manifest lines written before `capability` and `provider` named one of six fixed `backend`s.
 * They are mapped as they are read and never rewritten. The mapping, by backend, tool and kind:
 *
 * | backend     | tool              | kind    | capability | provider        |
 * |-------------|-------------------|---------|------------|-----------------|
 * | local       | names comfy       | image   | image      | comfyui-local   |
 * | local       | names comfy       | video   | video      | comfyui-local   |
 * | local       | tts               | audio   | voice      | tts             |
 * | local       | music-model-1.5   | audio   | music      | music-model-1-5 |
 * | local       | blender           | model3d | model3d    | blender         |
 * | local       | numpy             | data    | render     | numpy           |
 * | local       | Local Edit (sox)  | audio   | music      | local-edit-sox  |
 * | comfy-cloud | comfyui           | image   | image      | comfy-cloud     |
 * | comfy-cloud | comfyui           | video   | video      | comfy-cloud     |
 * | elevenlabs  | elevenlabs        | audio   | voice      | elevenlabs      |
 * | synth       | framevise synth   | audio   | sfx        | framevise       |
 * | capture     | playwright        | capture | capture    | playwright      |
 * | import      | framevise import  | image   | import     | user            |
 *
 * A local tool's provider is `comfyui-local` when the tool names comfy, else the tool as a slug.
 * Audio is a voice when its tool names tts, voice or speech (and always from elevenlabs), else
 * music; a data file is something a tool rendered. The engine's writers and the lab importer use
 * the same rules.
 */
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, test } from "node:test";
import { appendAssets, labAsset, readManifest } from "../../src/manifest/index.ts";
import { RefusalError } from "../../src/process/index.ts";

const TABLE: [backend: string, tool: string, kind: string, capability: string, provider: string][] =
  [
    ["local", "ComfyUI", "image", "image", "comfyui-local"],
    ["local", "comfyui-txt2vid", "video", "video", "comfyui-local"],
    ["local", "tts", "audio", "voice", "tts"],
    ["local", "music-model-1.5", "audio", "music", "music-model-1-5"],
    ["local", "blender", "model3d", "model3d", "blender"],
    ["local", "numpy", "data", "render", "numpy"],
    ["local", "Local Edit (sox)", "audio", "music", "local-edit-sox"],
    ["comfy-cloud", "comfyui", "image", "image", "comfy-cloud"],
    ["comfy-cloud", "comfyui", "video", "video", "comfy-cloud"],
    ["elevenlabs", "elevenlabs", "audio", "voice", "elevenlabs"],
    ["synth", "framevise synth", "audio", "sfx", "framevise"],
    ["capture", "playwright", "capture", "capture", "playwright"],
    ["import", "framevise import", "image", "import", "user"],
  ];

/** An old manifest line, as the engine wrote it before `capability` and `provider`. */
const oldLine = (id: string, backend: string, tool: string, kind: string) => ({
  id,
  kind,
  files: [{ path: `${id}.bin`, sha256: "a".repeat(64) }],
  tool,
  backend,
  cost: { credits: 0 },
  licence: { id: "unknown", commercial: "unknown" },
  made: { at: "2026-12-18T21:10:21Z" },
});

describe("old manifest lines", () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "fv-old-lines-"));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  const write = (rows: unknown[]) =>
    writeFileSync(join(dir, "manifest.jsonl"), rows.map((r) => `${JSON.stringify(r)}\n`).join(""));

  test("read through the mapping table, the file left as it was", () => {
    write(TABLE.map(([backend, tool, kind], i) => oldLine(`a${i}`, backend, tool, kind)));
    const before = readFileSync(join(dir, "manifest.jsonl"));
    const rows = readManifest(dir);
    assert.deepEqual(
      rows.map((r) => [r.capability, r.provider]),
      TABLE.map(([, , , capability, provider]) => [capability, provider]),
    );
    assert.ok(rows.every((r) => !("backend" in r)));
    assert.deepEqual(readFileSync(join(dir, "manifest.jsonl")), before);
  });

  test("old and new lines read side by side, and an append after them keeps the old bytes", () => {
    write([oldLine("old", "synth", "framevise synth", "audio")]);
    const before = readFileSync(join(dir, "manifest.jsonl"), "utf8");
    const { backend: _b, ...rest } = oldLine("new", "", "comfyui", "image");
    appendAssets(dir, [{ ...rest, capability: "image", provider: "gemini" }]);
    assert.ok(readFileSync(join(dir, "manifest.jsonl"), "utf8").startsWith(before));
    assert.deepEqual(
      readManifest(dir).map((r) => [r.id, r.provider]),
      [
        ["old", "framevise"],
        ["new", "gemini"],
      ],
    );
  });

  test("a backend the old list never had is refused, naming the line", () => {
    write([oldLine("a", "local", "tts", "audio"), oldLine("b", "openai", "tts", "audio")]);
    assert.throws(
      () => readManifest(dir),
      (e: unknown) => e instanceof RefusalError && /line 2/.test(e.message),
    );
  });

  test("a backend beside the new fields is refused, not silently dropped", () => {
    write([{ ...oldLine("a", "local", "tts", "audio"), capability: "voice", provider: "tts" }]);
    assert.throws(() => readManifest(dir), RefusalError);
  });

  test("a writer may not append an old-shape row", () => {
    assert.throws(() => appendAssets(dir, [oldLine("a", "local", "tts", "audio")]), RefusalError);
  });
});

describe("a ComfyUI Cloud row from the lab", () => {
  test("names comfy-cloud as its provider and as the account its credits bill", () => {
    const raw = {
      backend: "comfy-cloud",
      credits: 35,
      files: ["/lab/art/coats.png"],
      time: "2026-12-18T21:10:21Z",
    };
    const a = labAsset({
      raw,
      line: 1,
      id: "art-coats",
      files: [{ path: "art/coats.png", sha256: "a".repeat(64) }],
    });
    assert.equal(a.provider, "comfy-cloud");
    assert.equal(a.cost.provider, "comfy-cloud");
    assert.equal(a.cost.credits, 35);
  });
});
