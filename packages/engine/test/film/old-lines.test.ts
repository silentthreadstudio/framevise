/**
 * Manifest lines written before `capability` and `provider` named one of six fixed `backend`s.
 * They are mapped as they are read and never rewritten. Capability says what the file is, never
 * how it arrived; provider says who made it. The mapping, by backend, id, tool and kind:
 *
 * | backend     | id                  | tool             | kind    | capability | provider        |
 * |-------------|---------------------|------------------|---------|------------|-----------------|
 * | local       | art-queue           | ComfyUI          | image   | image      | comfyui-local   |
 * | local       | clip                | comfyui-txt2vid  | video   | video      | comfyui-local   |
 * | local       | timeline-take       | tts              | audio   | voice      | tts             |
 * | local       | music-takes-101     | music-model-1.5  | audio   | music      | music-model-1-5 |
 * | local       | coat                | blender          | model3d | model3d    | blender         |
 * | local       | words               | numpy            | data    | render     | numpy           |
 * | local       | sound-music-track   | local edit       | audio   | music      | local-edit      |
 * | local       | sound-sfx-slide     | local edit       | audio   | sfx        | local-edit      |
 * | comfy-cloud | art-coats           | comfyui          | image   | image      | comfy-cloud     |
 * | comfy-cloud | b2-clip             | comfyui          | video   | video      | comfy-cloud     |
 * | elevenlabs  | narration           | elevenlabs       | audio   | voice      | elevenlabs      |
 * | elevenlabs  | sound-sfx-door      | elevenlabs       | audio   | sfx        | elevenlabs      |
 * | elevenlabs  | b2-music            | elevenlabs       | audio   | music      | elevenlabs      |
 * | elevenlabs  | sound-score-bed     | elevenlabs       | audio   | music      | elevenlabs      |
 * | elevenlabs  | intro               | elevenlabs song  | audio   | music      | elevenlabs      |
 * | elevenlabs  | sound-theme-sfx     | elevenlabs       | audio   | sfx        | elevenlabs      |
 * | elevenlabs  | sound-tracker       | elevenlabs       | audio   | voice      | elevenlabs      |
 * | synth       | sfx-synth-knock     | framevise synth  | audio   | sfx        | framevise       |
 * | capture     | tape-1              | playwright       | capture | capture    | playwright      |
 * | import      | beats-b1-audio-tick | framevise import | audio   | sfx        | user            |
 * | import      | sound-score         | framevise import | audio   | music      | user            |
 * | import      | sound-ticket-booth  | framevise import | audio   | music      | user            |
 * | import      | art-sketch          | framevise import | image   | image      | user            |
 *
 * Provider: `user` for a file someone brought in; `comfyui-local` when a local tool names comfy,
 * else the tool as a slug; the named service for comfy-cloud and elevenlabs; `framevise` for the
 * engine's synth. Capability: an image, video, 3D model or capture is what its kind says, and a
 * data file is something a tool rendered. Audio is split by the whole words of its id and tool:
 * sfx, tick, knock, slide, swish or whoosh make an effect (so `ticket` does not); else tts, voice,
 * speech or narration make a voice; else it is music. From elevenlabs, an effect word still wins
 * first, then music, track, score, theme or song make music (so `tracker` does not), and any
 * other sound is a voice. A synth row is always an effect and a capture row always a capture.
 * The engine's writers and the lab importer use the same rules.
 */
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, test } from "node:test";
import { appendAssets, labAsset, readManifest } from "../../src/manifest/index.ts";
import { RefusalError } from "../../src/process/index.ts";

type Row = [backend: string, id: string, tool: string, kind: string, cap: string, prov: string];
const TABLE: Row[] = [
  ["local", "art-queue", "ComfyUI", "image", "image", "comfyui-local"],
  ["local", "clip", "comfyui-txt2vid", "video", "video", "comfyui-local"],
  ["local", "timeline-take", "tts", "audio", "voice", "tts"],
  ["local", "music-takes-101", "music-model-1.5", "audio", "music", "music-model-1-5"],
  ["local", "coat", "blender", "model3d", "model3d", "blender"],
  ["local", "words", "numpy", "data", "render", "numpy"],
  ["local", "sound-music-track", "local edit", "audio", "music", "local-edit"],
  ["local", "sound-sfx-slide", "local edit", "audio", "sfx", "local-edit"],
  ["comfy-cloud", "art-coats", "comfyui", "image", "image", "comfy-cloud"],
  ["comfy-cloud", "b2-clip", "comfyui", "video", "video", "comfy-cloud"],
  ["elevenlabs", "narration", "elevenlabs", "audio", "voice", "elevenlabs"],
  ["elevenlabs", "sound-sfx-door", "elevenlabs", "audio", "sfx", "elevenlabs"],
  ["elevenlabs", "b2-music", "elevenlabs", "audio", "music", "elevenlabs"],
  ["elevenlabs", "sound-score-bed", "elevenlabs", "audio", "music", "elevenlabs"],
  ["elevenlabs", "intro", "elevenlabs song", "audio", "music", "elevenlabs"],
  ["elevenlabs", "sound-theme-sfx", "elevenlabs", "audio", "sfx", "elevenlabs"],
  ["elevenlabs", "sound-tracker", "elevenlabs", "audio", "voice", "elevenlabs"],
  ["synth", "sfx-synth-knock", "framevise synth", "audio", "sfx", "framevise"],
  ["capture", "tape-1", "playwright", "capture", "capture", "playwright"],
  ["import", "beats-b1-audio-tick", "framevise import", "audio", "sfx", "user"],
  ["import", "sound-score", "framevise import", "audio", "music", "user"],
  ["import", "sound-ticket-booth", "framevise import", "audio", "music", "user"],
  ["import", "art-sketch", "framevise import", "image", "image", "user"],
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
    write(TABLE.map(([backend, id, tool, kind]) => oldLine(id, backend, tool, kind)));
    const before = readFileSync(join(dir, "manifest.jsonl"));
    const rows = readManifest(dir);
    assert.deepEqual(
      rows.map((r) => [r.id, r.capability, r.provider]),
      TABLE.map(([, id, , , capability, provider]) => [id, capability, provider]),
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
