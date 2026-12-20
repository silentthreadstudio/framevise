/**
 * A film may mark spans of film seconds where the picture is meant to hold nearly still, each with
 * its reason, so the motion check passes a nearly still stretch there (board draft 88). The field
 * is optional and additive: films without it stay valid, and Zod and the emitted JSON Schema agree
 * on every case. A span that ends before it starts or after the film, and spans out of order or
 * overlapping, are rules across fields, which JSON Schema cannot hold: `validateFilm` reports them.
 */
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { Ajv2020 } from "ajv/dist/2020.js";
import { Film, jsonSchemas, validateFilm } from "../../src/index.ts";
import { loadFixture } from "../load-fixture.ts";

const ajv = new Ajv2020({ strict: true, allErrors: true, validateFormats: false });
const jsonSchema = ajv.compile(jsonSchemas()["film.v0.json"]);

/** The fixtures and where each ends: two beats of 6.5 and 8 s; windows to 23 s. */
const FILMS: [string, number][] = [
  ["valid/beat-film", 14.5],
  ["valid/windowed-film", 23],
];

const withStill = (name: string, intendedStill: unknown) => ({
  ...(loadFixture(name).film as object),
  intendedStill,
});

/** Both validators give `ok` for `film`. */
function agree(film: unknown, ok: boolean, label: string) {
  assert.equal(Film.safeParse(film).success, ok, `Zod, ${label}`);
  assert.equal(jsonSchema(film), ok, `JSON Schema, ${label}`);
}

describe("film.intendedStill", () => {
  for (const [name, end] of FILMS) {
    test(`${name}: a film without the field stays valid`, () => {
      const film = loadFixture(name).film as object;
      assert.equal(Object.hasOwn(film, "intendedStill"), false);
      agree(film, true, "absent");
      assert.deepEqual(validateFilm(loadFixture(name)), []);
    });

    test(`${name}: ordered spans inside the film pass and reach the parsed film`, () => {
      const spans = [
        { from: 0, to: 2, reason: "title hold" },
        { from: 2, to: 3.5, reason: "fade to the editor" },
        { from: end - 1, to: end, reason: "end card" },
      ];
      const film = withStill(name, spans);
      agree(film, true, "three spans");
      agree(withStill(name, []), true, "no spans");
      assert.deepEqual(validateFilm({ ...loadFixture(name), film }), []);
      assert.deepEqual(Film.parse(film).intendedStill, spans);
    });
  }

  test("both validators refuse a misshapen span", () => {
    const cases: [string, unknown][] = [
      ["no reason", [{ from: 0, to: 1 }]],
      ["an empty reason", [{ from: 0, to: 1, reason: "" }]],
      ["a blank reason", [{ from: 0, to: 1, reason: "  " }]],
      ["a negative start", [{ from: -1, to: 1, reason: "hold" }]],
      ["an end of 0", [{ from: 0, to: 0, reason: "hold" }]],
      ["an unknown key", [{ from: 0, to: 1, reason: "hold", frames: 30 }]],
      ["one span, not a list", { from: 0, to: 1, reason: "hold" }],
    ];
    for (const [label, spans] of cases) agree(withStill("valid/beat-film", spans), false, label);
  });

  for (const [name, end] of FILMS) {
    test(`${name}: a span backwards, past the end, out of order or overlapping is reported`, () => {
      const film = withStill(name, [
        { from: 1, to: 2, reason: "a" },
        { from: 3, to: 2.5, reason: "backwards" },
        { from: 4, to: 6, reason: "b" },
        { from: 5, to: 7, reason: "overlaps the one before" },
        { from: 0.5, to: 1, reason: "before the one before" },
        { from: end - 1, to: end + 1, reason: "past the end" },
      ]);
      agree(film, true, "the shape alone");
      assert.deepEqual(
        validateFilm({ ...loadFixture(name), film }).map((i) => [i.rule, i.path]),
        [
          ["still-range", "/intendedStill/1"],
          ["still-order", "/intendedStill/3"],
          ["still-order", "/intendedStill/4"],
          ["still-range", "/intendedStill/5"],
        ],
      );
    });
  }
});
