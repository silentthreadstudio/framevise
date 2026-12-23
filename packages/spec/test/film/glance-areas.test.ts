/** `glanceAreas` in beat.json: parts of the frame whose small text is seen and not read (D119). */
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { Beat } from "../../src/film/beat.ts";
import { validateFilm } from "../../src/film/validate.ts";
import { loadFixture } from "../load-fixture.ts";

const ID = "b1-open";
const BOX = { x: 10, y: 10, w: 100, h: 50 };

function withAreas(glanceAreas: unknown) {
  const input = loadFixture("valid/beat-film");
  input.beats[ID] = { ...(input.beats[ID] as object), glanceAreas };
  return input;
}

describe("beat.glanceAreas", () => {
  test("takes a box per format, with or without times", () => {
    const input = withAreas([
      { box: { "16x9": BOX }, glance: "a drawn editor" },
      { box: { "16x9": BOX }, from: { t: 1 }, to: { t: 2 }, glance: "a drawn editor" },
    ]);
    assert.deepEqual(validateFilm(input), []);
    assert.equal(Beat.parse(input.beats[ID]).glanceAreas?.length, 2);
  });

  test("needs a reason, as text's glance does", () => {
    for (const glance of [undefined, "", "   ", "x".repeat(301)]) {
      const issues = validateFilm(withAreas([{ box: { "16x9": BOX }, glance }]));
      assert.deepEqual(
        issues.map((i) => [i.rule, i.path]),
        [["shape", "/glanceAreas/0/glance"]],
        String(glance),
      );
    }
  });

  test("refuses a 21st area, saying what to do", () => {
    const one = { box: { "16x9": BOX }, glance: "a drawn editor" };
    assert.deepEqual(validateFilm(withAreas(Array(20).fill(one))), []);
    const [issue] = validateFilm(withAreas(Array(21).fill(one)));
    assert.match(
      issue?.message ?? "",
      /at most 20 areas: use one box around the text's whole path/,
    );
  });

  test("names a format the film does not declare, and a mark nothing emits", () => {
    const issues = validateFilm(
      withAreas([{ box: { "4x5": BOX }, to: { mark: "beat:b1-open.cue:nowhere" }, glance: "ui" }]),
    );
    assert.deepEqual(
      issues.map((i) => [i.rule, i.path]),
      [
        ["undeclared-format", "/glanceAreas/0/box/4x5"],
        ["unknown-mark", "/glanceAreas/0/to"],
      ],
    );
  });
});
