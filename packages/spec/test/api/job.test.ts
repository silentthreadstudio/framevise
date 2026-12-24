/** `voice/lines.json` and the voice job's request, as the engine takes them. */
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { SPOKEN_MAX, VoiceJobRequest, VoiceLines } from "../../src/index.ts";

const ok = (value: unknown) => VoiceLines.safeParse(value).success;

describe("voice lines", () => {
  test("take lines and how odd words are said", () => {
    assert.ok(ok({ lines: ["A cache is a bet."] }));
    assert.ok(ok({ lines: ["It costs $5."], spoken: { $5: "five dollars" } }));
  });

  test("refuse a control character, too much text and any other field", () => {
    for (const bad of [
      { lines: [] },
      { lines: [" "] },
      { lines: ["a\u0000"] },
      { lines: ["a\u202e"] },
      { lines: ["a".repeat(1001)] },
      { lines: Array(201).fill("a") },
      { lines: ["a"], file: "take.wav" },
      { lines: ["a"], spoken: { "a ": "b" } },
      { lines: ["a"], spoken: { "a\u001b": "b" } },
      { lines: ["a"], spoken: { a: "b\n" } },
      { lines: ["a"], spoken: { [Array(21).fill("a").join(" ")]: "b" } },
      {
        lines: ["a"],
        spoken: Object.fromEntries(
          Array.from({ length: SPOKEN_MAX + 1 }, (_, i) => [`w${i}`, "a"]),
        ),
      },
      JSON.parse('{"lines": ["a"], "spoken": {"__proto__": "b"}}'),
    ]) {
      assert.equal(ok(bad), false, JSON.stringify(bad).slice(0, 80));
    }
  });
});

describe("a voice job request", () => {
  test("takes a Kokoro voice name and a speed the aligner can follow, and no path", () => {
    const takes = (more: object) => VoiceJobRequest.safeParse({ film: "/f", ...more }).success;
    assert.ok(takes({ voice: "bm_george", speed: 0.8, id: "warm", with: "kokoro" }));
    for (const bad of [
      { voice: "../x" },
      { speed: 0.7 },
      { speed: 2.1 },
      { id: "a/b" },
      { with: "none" },
      { out: "x" },
    ]) {
      assert.equal(takes(bad), false, JSON.stringify(bad));
    }
  });
});

test("refuses a spoken key that starts or ends with punctuation alone", () => {
  for (const key of ["safe —", "safe ...", "( safe", "safe -", "so — "]) {
    assert.ok(!ok({ lines: ["a"], spoken: { [key.trim()]: "b" } }), key);
  }
  for (const key of ["safe—", "(safe", "AT & T", "one — two", "5 %", "§"]) {
    assert.ok(ok({ lines: ["a"], spoken: { [key]: "b" } }), key);
  }
});
