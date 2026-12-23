import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { ConceptOption, DEFAULT_STAGES, Measurement, TextLine } from "@framevise/spec";
import { MIN_TEXT_CAP_PX } from "../../src/checks/floors.ts";
import { MAX_NEAR_STILL_SECONDS, MAX_STILL_SHARE } from "../../src/checks/renders.ts";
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

  test("package and publish have no rules yet", () => {
    const empty = DEFAULT_STAGES.filter((stage) => briefFor(stage).length === 0);
    assert.deepEqual(empty, ["package", "publish"]);
    assert.deepEqual(briefFor("material"), []);
    assert.deepEqual(briefFor("constructor"), []);
  });

  test("script asks for the grey film, its joins and the commands that make it", () => {
    const script = briefFor("script").join("\n");
    assert.match(script, /grey boxes/i);
    assert.match(script, /"beats" in place of "composition"/);
    assert.match(script, /carries across a join is the same box on both sides/);
    assert.match(script, /framevise render all.*framevise mix.*framevise assemble/);
    assert.match(script, /facts\.json/);
    assert.match(script, /framevise cues build/);
    assert.match(script, new RegExp(`under ${MIN_TEXT_CAP_PX} px`));
    assert.match(script, new RegExp(`over ${MAX_NEAR_STILL_SECONDS} s needs intendedStill`));
    assert.match(script, new RegExp(`at most ${MAX_STILL_SHARE * 100} %`));
  });

  for (const stage of ["beat", "build"]) {
    test(`${stage} opens the named techniques and reads its limits from the checks`, () => {
      const brief = briefFor(stage).join("\n");
      assert.match(brief, /open the entries .*techniques name in film\.json/);
      assert.match(brief, new RegExp(`under ${MIN_TEXT_CAP_PX} px`));
      assert.match(brief, new RegExp(`over ${MAX_NEAR_STILL_SECONDS} s without its intendedStill`));
      assert.match(brief, new RegExp(`at most ${MAX_STILL_SHARE * 100} %`));
    });
  }

  for (const stage of ["assemble", "film"]) {
    test(`${stage} says only framevise's own videos are taken`, () => {
      const brief = briefFor(stage).join("\n");
      assert.match(brief, /framevise assemble/);
      assert.match(brief, /never edit, re-encode or copy a video into film\/renders/);
    });
  }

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
