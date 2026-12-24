/** The cue table of a film made before `plays` is the same, byte for byte, as it was then. */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { describe, test } from "node:test";
import { buildCues } from "../../src/cues/index.ts";
import { beat, beatRef, film } from "./film.ts";

describe("an old film's cue table", () => {
  test("is byte for byte what it was", () => {
    const made = film([
      beatRef("b1", 2.1, { slice: [0.3, 2], at: 0.37 }),
      beatRef("b2", 1.7),
      beatRef("b3", 3.3, { slice: [2, 5.1], at: 0.1 }),
    ]);
    const words = Array.from({ length: 16 }, (_, i) => ({
      id: `w${i}`,
      text: `t${i}`,
      start: 0.3 + i * 0.29,
      end: 0.5 + i * 0.29,
    }));
    const { table, issues } = buildCues({
      film: made,
      beats: {
        b1: beat("b1", {
          triggers: { a: { mark: "voice:w0.start" } },
          cues: { list: [{ t: 0.1 }, { mark: "voice:w3.end", offset: -0.033 }] },
        }),
        b2: beat("b2", { cues: { after: { mark: "beat:b1.cue:x" }, own: { t: 0.77 } } }),
        b3: beat("b3", { triggers: { z: { mark: "voice:w9.start" } } }),
      },
      words,
    });
    const text = JSON.stringify({ table, issues }, null, 2);
    assert.equal(
      createHash("sha256").update(text).digest("hex"),
      "9cb0340726764ed0fe2e1afaa0e3dd4f4f82198bc7492821ac8492b95f00504e",
    );
  });
});
