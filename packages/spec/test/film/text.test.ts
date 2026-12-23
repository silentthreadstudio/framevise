/**
 * The on-screen text a beat plan names: each a `world.text` key with when it comes and goes.
 * Optional and additive: films without it stay valid, and Zod and the JSON Schema agree.
 */
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { Ajv2020 } from "ajv/dist/2020.js";
import { Beat, jsonSchemas, validateFilm } from "../../src/index.ts";
import { loadFixture } from "../load-fixture.ts";

const ajv = new Ajv2020({ strict: true, allErrors: true, validateFormats: false });
const jsonSchema = ajv.compile(jsonSchemas()["beat.v0.json"]);

const ID = "b1-open";
const FILE = `beats/${ID}/beat.json`;
const shown = { id: "open-title", on: { t: 0 }, off: { mark: "voice:w5.end", offset: 0.5 } };

/** The fixture with `text` on its first beat. */
function withText(text: unknown) {
  const input = loadFixture("valid/beat-film");
  input.beats[ID] = { ...(input.beats[ID] as object), text };
  return input;
}

const issues = (text: unknown) =>
  validateFilm(withText(text)).map(({ rule, file, path }) => ({ rule, file, path }));

describe("a beat plan's on-screen text", () => {
  test("passes, reaches the parsed beat, and may be shown twice", () => {
    const input = withText([shown, { ...shown, on: { t: 6 }, off: { t: 7 } }]);
    assert.deepEqual(validateFilm(input), []);
    assert.equal(jsonSchema(input.beats[ID]), true);
    assert.equal(Beat.parse(input.beats[ID]).text?.length, 2);
  });

  test("a beat without it stays valid", () => {
    assert.equal(Beat.parse(loadFixture("valid/beat-film").beats[ID]).text, undefined);
  });

  const refused: [string, object][] = [
    ["no id", { on: shown.on, off: shown.off }],
    ["no on", { id: shown.id, off: shown.off }],
    ["no off", { id: shown.id, on: shown.on }],
    ["an unknown key", { ...shown, dur: 1 }],
    ["a blank glance", { ...shown, glance: "  " }],
    ["a glance that is no sentence", { ...shown, glance: true }],
  ];
  for (const [label, entry] of refused) {
    test(`refuses ${label}, in Zod and in the JSON Schema`, () => {
      const beat = withText([entry]).beats[ID];
      assert.equal(Beat.safeParse(beat).success, false);
      assert.equal(jsonSchema(beat), false);
    });
  }

  test("may be marked as seen and not read, with the reason", () => {
    const input = withText([{ ...shown, glance: "one of three sums that pass as a rhythm" }]);
    assert.deepEqual(validateFilm(input), []);
    assert.equal(jsonSchema(input.beats[ID]), true);
    assert.match(Beat.parse(input.beats[ID]).text?.[0]?.glance ?? "", /rhythm/);
  });

  test("a glance of 300 characters passes, a longer one is an issue, astral ones too", () => {
    for (const [glance, ok] of [
      ["g".repeat(300), true],
      ["🎬".repeat(300), true],
      ["g".repeat(301), false],
      ["g".repeat(3_000_000), false],
    ] as const) {
      const beat = withText([{ ...shown, glance }]).beats[ID];
      assert.equal(Beat.safeParse(beat).success, ok, `Zod, ${glance.length}`);
      assert.equal(jsonSchema(beat), ok, `JSON Schema, ${glance.length}`);
    }
  });

  test("an id world.text does not have is an issue", () => {
    for (const id of ["nope", "constructor"]) {
      assert.deepEqual(issues([{ ...shown, id }]), [
        { rule: "unknown-text", file: FILE, path: "/text/0/id" },
      ]);
    }
  });

  test("a mark its times name that nothing emits is an issue", () => {
    const off = { mark: "voice:w999.end" };
    assert.deepEqual(issues([{ ...shown, off }]), [
      { rule: "unknown-mark", file: FILE, path: "/text/0/off" },
    ]);
  });
});
