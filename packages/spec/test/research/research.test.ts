/** The research shapes, and the visible option line, which Zod and JSON Schema judge alike. */
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { Ajv2020 } from "ajv/dist/2020.js";
import { Fact, GateDecisions, GateOption, jsonSchemas, Measurement } from "../../src/index.ts";

const ajv = new Ajv2020({ strict: true, allErrors: true, validateFormats: false });
const decisions = ajv.compile(jsonSchemas()["decisions.v0.json"]);

describe("a gate option line", () => {
  const cases: [string, string, boolean][] = [
    ["words", "the census figure", true],
    ["one symbol", "%", true],
    ["an emoji alone", "\u{1F600}", true],
    ["spaces", "   ", false],
    ["no-break and ideographic spaces", "\u00a0\u3000", false],
    ["joiners", "\u200c\u200d\u2060", false],
    ["a byte order mark", "\ufeff", false],
    ["a soft hyphen", "\u00ad", false],
    ["a variation selector", "\ufe0f", false],
    ["a Hangul filler", "\u3164", false],
    ["a blank braille cell", "\u2800", false],
    ["tag characters", "\u{E0041}\u{E0042}", false],
    ["nothing", "", false],
  ];
  for (const [label, line, ok] of cases) {
    test(label, () => {
      const file = {
        gate_id: "toy.research",
        stage: "research",
        status: "decided",
        decisions: [
          { verdict: "approve", at: "2026-12-20T10:00:00Z", options: [{ id: "a", line }] },
        ],
      };
      assert.equal(GateOption.safeParse({ id: "a", line }).success, ok, "Zod");
      assert.equal(GateDecisions.safeParse(file).success, ok, "Zod, decisions");
      assert.equal(decisions(file), ok, "JSON Schema");
    });
  }
});

describe("Measurement", () => {
  const whole = {
    command: "node bench.mjs",
    script: "bench.mjs",
    output: "out.txt",
    date: "2026-12-20",
    machine: "M3 Max, 36 GB, macOS 15",
  };

  test("needs all five fields, none blank", () => {
    assert.ok(Measurement.safeParse(whole).success);
    for (const field of Object.keys(whole)) {
      assert.equal(Measurement.safeParse({ ...whole, [field]: undefined }).success, false, field);
      assert.equal(Measurement.safeParse({ ...whole, [field]: " " }).success, false, field);
    }
  });

  test("names its files within its own folder", () => {
    for (const name of ["../out.txt", "a/out.txt", "a\\out.txt", "/etc/hosts", ".", ".."]) {
      assert.equal(Measurement.safeParse({ ...whole, output: name }).success, false, name);
    }
  });
});

describe("Fact", () => {
  const fact = { claim: "41% faster", where: "script.md" };

  test("sits in the script or in one on-screen text", () => {
    assert.ok(Fact.safeParse(fact).success);
    assert.ok(Fact.safeParse({ ...fact, where: "world.text.stat" }).success);
    for (const where of ["script.md:3", "world.text.", "film.json"]) {
      assert.equal(Fact.safeParse({ ...fact, where }).success, false, where);
    }
  });

  test("refuses a source with a part missing and a notAClaim with no reason", () => {
    const source = { url: "https://example.org", title: "A page", retrieved: "2026-12-20" };
    assert.ok(Fact.safeParse({ ...fact, source }).success);
    assert.equal(Fact.safeParse({ ...fact, source: { ...source, title: "" } }).success, false);
    assert.equal(Fact.safeParse({ ...fact, notAClaim: {} }).success, false);
  });
});
