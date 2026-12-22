import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { ConceptOption, DEFAULT_STAGES, Measurement, TextLine } from "@framevise/spec";
import { BRIEF_MAX_LINES, BRIEFS, briefFor } from "../../src/film/briefs/index.ts";

/** A line that wraps more than once would make the brief longer than a screen. */
const LINE_MAX = 120;

describe("stage briefs", () => {
  test("each default stage has one, short enough for a screen", () => {
    assert.deepEqual(Object.keys(BRIEFS).sort(), [...DEFAULT_STAGES].sort());
    for (const [stage, lines] of Object.entries(BRIEFS)) {
      assert.ok(lines.length <= BRIEF_MAX_LINES, `${stage}: ${lines.length} lines`);
      for (const line of lines) {
        assert.ok(TextLine.safeParse(line).success, `${stage}: ${line}`);
        assert.ok(line.length <= LINE_MAX, `${stage}: ${line.length} characters: ${line}`);
      }
    }
  });

  test("research, concept, look, styleframes and script have rules; the other stages none yet", () => {
    const written = DEFAULT_STAGES.filter((stage) => briefFor(stage).length > 0);
    assert.deepEqual(written, ["research", "concept", "look", "styleframes", "script"]);
    assert.deepEqual(briefFor("material"), []);
    assert.deepEqual(briefFor("constructor"), []);
  });

  test("research gives the date's format", () => {
    assert.match(briefFor("research").join("\n"), /date is YYYY-MM-DD/);
  });

  test("look asks how things are drawn and allows the fonts folder", () => {
    const look = briefFor("look").join("\n");
    assert.match(look, /never look like/);
    assert.match(look, /into fonts\//);
  });

  test("look covers everything the film shows, places too", () => {
    assert.match(briefFor("look").join("\n"), /each main thing.*how we know a place/);
  });

  test("styleframes fixes what fails instead of reporting it", () => {
    assert.match(briefFor("styleframes").join("\n"), /fix what fails, don't just report it/);
  });

  test("concept says what counts as material", () => {
    assert.match(briefFor("concept").join("\n"), /will show; \[\] when there are none/);
  });

  test("concept names the critic each option needs", () => {
    const concept = briefFor("concept").join("\n");
    assert.match(concept, /critic: \{by: critic\|author, failed: \[\{question, why\}\] or \[\]\}/);
  });

  test("names every field its stage's check needs", () => {
    for (const field of Object.keys(ConceptOption.shape)) {
      assert.match(briefFor("concept").join("\n"), new RegExp(field), field);
    }
    for (const field of Object.keys(Measurement.shape)) {
      assert.match(briefFor("research").join("\n"), new RegExp(field), field);
    }
  });
});
