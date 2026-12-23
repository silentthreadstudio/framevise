/**
 * What a beat plan says about a beat change (D64): what the beat carries into the next one, a
 * declared hard cut, and the techniques it uses. All optional and additive: films without them stay
 * valid, and Zod and the emitted JSON Schema agree on every case.
 */
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { Ajv2020 } from "ajv/dist/2020.js";
import { Film, jsonSchemas, validateFilm } from "../../src/index.ts";
import { loadFixture } from "../load-fixture.ts";

const ajv = new Ajv2020({ strict: true, allErrors: true, validateFormats: false });
const jsonSchema = ajv.compile(jsonSchemas()["film.v0.json"]);

const FIXTURE = "valid/beat-film";

/** The fixture with `part` added to its first beat. */
function withBeat(part: object): unknown {
  const film = structuredClone(loadFixture(FIXTURE).film) as { beats: object[] };
  film.beats[0] = { ...film.beats[0], ...part };
  return film;
}

/** Both validators give `ok` for `film`. */
function agree(film: unknown, ok: boolean, label: string) {
  assert.equal(Film.safeParse(film).success, ok, `Zod, ${label}`);
  assert.equal(jsonSchema(film), ok, `JSON Schema, ${label}`);
}

const carry = { element: "route", how: "coils into the stopwatch" };
const technique = { id: "match-cut", why: "the shape is the subject" };

describe("a beat plan's carries, hard cut and techniques", () => {
  test("a film without them stays valid", () => {
    agree(loadFixture(FIXTURE).film, true, "absent");
    assert.deepEqual(validateFilm(loadFixture(FIXTURE)), []);
  });

  test("they pass and reach the parsed film", () => {
    const part = {
      carries: [carry, { ...carry, element: "dot", becomes: "hand" }],
      transitionIn: { kind: "hard-cut", reason: "a new place" },
      techniques: [technique, { ...technique, id: "push-in" }],
    };
    const film = withBeat(part);
    agree(film, true, "all three");
    agree(withBeat({ carries: [], techniques: [] }), true, "empty lists");
    assert.deepEqual(validateFilm({ ...loadFixture(FIXTURE), film }), []);
    const [beat] = (Film.parse(film) as { beats: object[] }).beats;
    assert.deepEqual({ ...beat, ...part }, beat);
  });

  const refused: [string, object][] = [
    ["a carry with no how", { carries: [{ element: "route" }] }],
    ["a blank how", { carries: [{ ...carry, how: "  " }] }],
    ["an element with a space", { carries: [{ ...carry, element: "two names" }] }],
    ["an empty element", { carries: [{ ...carry, element: "" }] }],
    ["a becomes with a space", { carries: [{ ...carry, becomes: "two names" }] }],
    ["an unknown key on a carry", { carries: [{ ...carry, dur: 1 }] }],
    ["a hard cut with no reason", { transitionIn: { kind: "hard-cut" } }],
    ["a blank reason", { transitionIn: { kind: "hard-cut", reason: " " } }],
    ["a blank why", { techniques: [{ ...technique, why: " \n" }] }],
    ["a technique with no why", { techniques: [{ id: "match-cut" }] }],
    ["a blank id", { techniques: [{ ...technique, id: " " }] }],
    ["a third technique", { techniques: [technique, technique, technique] }],
  ];
  for (const [label, part] of refused) {
    test(`${label} is a validation issue`, () => {
      agree(withBeat(part), false, label);
      const issues = validateFilm({ ...loadFixture(FIXTURE), film: withBeat(part) });
      assert.ok(issues.length > 0 && issues.every((i) => i.rule === "shape"), label);
    });
  }
});
