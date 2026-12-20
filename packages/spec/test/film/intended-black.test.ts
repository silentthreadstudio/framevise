/**
 * A film may mark spans of film seconds where a black picture is intended, so the render check
 * lets a pure-black frame there pass. The field is optional and additive: films without it stay
 * valid, and Zod and the emitted JSON Schema agree on every case. A span that ends before it
 * starts is a rule across fields, which JSON Schema cannot hold: `validateFilm` reports it.
 */
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { Ajv2020 } from "ajv/dist/2020.js";
import { Film, jsonSchemas, validateFilm } from "../../src/index.ts";
import { loadFixture } from "../load-fixture.ts";

const ajv = new Ajv2020({ strict: true, allErrors: true, validateFormats: false });
const jsonSchema = ajv.compile(jsonSchemas()["film.v0.json"]);

const FILMS = ["valid/beat-film", "valid/windowed-film"];

const withBlack = (name: string, intendedBlack: unknown) => ({
  ...(loadFixture(name).film as object),
  intendedBlack,
});

/** Both validators give `ok` for `film`. */
function agree(film: unknown, ok: boolean, label: string) {
  assert.equal(Film.safeParse(film).success, ok, `Zod, ${label}`);
  assert.equal(jsonSchema(film), ok, `JSON Schema, ${label}`);
}

describe("film.intendedBlack", () => {
  for (const name of FILMS) {
    test(`${name}: a film without the field stays valid`, () => {
      const film = loadFixture(name).film as object;
      assert.equal(Object.hasOwn(film, "intendedBlack"), false);
      agree(film, true, "absent");
      assert.deepEqual(validateFilm(loadFixture(name)), []);
    });

    test(`${name}: spans in film seconds pass and reach the parsed film`, () => {
      const spans = [
        { from: 0, to: 0.5 },
        { from: 61.6, to: 63.05 },
      ];
      const film = withBlack(name, spans);
      agree(film, true, "two spans");
      agree(withBlack(name, []), true, "no spans");
      assert.deepEqual(validateFilm({ ...loadFixture(name), film }), []);
      assert.deepEqual(Film.parse(film).intendedBlack, spans);
    });
  }

  test("both validators refuse a misshapen span", () => {
    const cases: [string, unknown][] = [
      ["a negative start", [{ from: -1, to: 1 }]],
      ["an end of 0", [{ from: 0, to: 0 }]],
      ["a missing end", [{ from: 0 }]],
      ["an unknown key", [{ from: 0, to: 1, frames: 30 }]],
      ["a time as a string", [{ from: "0", to: 1 }]],
      ["a bare pair", [[0, 1]]],
      ["one span, not a list", { from: 0, to: 1 }],
    ];
    for (const [label, spans] of cases) agree(withBlack("valid/beat-film", spans), false, label);
  });

  for (const name of FILMS) {
    test(`${name}: a span that does not end after its start is reported at its pointer`, () => {
      const film = withBlack(name, [
        { from: 0, to: 1 },
        { from: 2, to: 1 },
        { from: 3, to: 3 },
      ]);
      agree(film, true, "the shape alone");
      assert.deepEqual(
        validateFilm({ ...loadFixture(name), film }).map((i) => [i.rule, i.path]),
        [
          ["black-range", "/intendedBlack/1"],
          ["black-range", "/intendedBlack/2"],
        ],
      );
    });
  }
});
