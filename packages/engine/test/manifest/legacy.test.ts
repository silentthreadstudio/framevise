/** Old `backend` rows still read, and every kind, `font` among them, has its capability. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { Asset } from "@framevise/spec";
import { capabilityOf, fromOldLine } from "../../src/manifest/index.ts";

test("a kind that is no sound is its own capability, a font among them", () => {
  for (const kind of ["image", "video", "model3d", "capture", "font"] as const) {
    assert.equal(capabilityOf(kind, "a-sfx"), kind);
  }
});

test("a row from before capability, author and read date still parses", () => {
  const old = {
    id: "beep",
    kind: "audio",
    files: [{ path: "sound/beep.wav", sha256: "a".repeat(64) }],
    tool: "framevise synth",
    backend: "synth",
    cost: { credits: 0 },
    licence: { id: "unknown", commercial: "unknown" },
    source: { note: "from an earlier film" },
    made: { at: "2026-12-18T21:10:21Z" },
  };
  const row = Asset.parse(fromOldLine(old));
  assert.deepEqual([row.capability, row.provider], ["sfx", "framevise"]);
});
