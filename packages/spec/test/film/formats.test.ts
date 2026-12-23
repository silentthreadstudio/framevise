import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { Ajv2020 } from "ajv/dist/2020.js";
import { Film, FormatId, jsonSchemas, NewFilmRequest, validateFilm } from "../../src/index.ts";
import { loadFixture } from "../load-fixture.ts";

const filmSchema = new Ajv2020({ strict: true, allErrors: true, validateFormats: false }).compile(
  jsonSchemas()["film.v0.json"],
);

/** The windowed fixture with `format` as its only one, at a size of its own. */
function only(format: string) {
  const input = loadFixture("valid/windowed-film");
  const film = input.film as {
    formats: Record<string, object>;
    composition: { roots: Record<string, string> };
  };
  const one = { ...film.formats["1x1"], w: 1080, h: 1350 };
  film.formats = { [format]: one };
  film.composition.roots = { [format]: "film.html" };
  return input;
}

describe("the formats a film is designed in", () => {
  test("are four, with 4:5 added after the three older ones", () => {
    assert.deepEqual(FormatId.options, ["16x9", "9x16", "1x1", "4x5"]);
  });

  for (const format of ["16x9", "9x16", "1x1", "4x5"]) {
    test(`a film with only ${format} is valid`, () => {
      const input = only(format);
      assert.deepEqual(validateFilm(input), []);
      assert.equal(filmSchema(input.film), true);
      assert.ok(Film.safeParse(input.film).success);
    });
  }

  test("a new film may be asked for in one format, and only in a known one", () => {
    const request = { slug: "demo", root: "/films" };
    assert.ok(NewFilmRequest.safeParse(request).success);
    assert.ok(NewFilmRequest.safeParse({ ...request, format: "4x5" }).success);
    assert.equal(NewFilmRequest.safeParse({ ...request, format: "4x3" }).success, false);
  });
});
