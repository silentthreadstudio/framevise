/** A film designed in 4:5 alone: it reads, its cues build and its cue check passes. */
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { checkCueRange } from "../../src/checks/cues.ts";
import { buildCues } from "../../src/cues/index.ts";
import { beat, beatRef, film } from "../cues/film.ts";

const alone = () => {
  const base = film([beatRef("b1", 2)], { driver: { kind: "authored" } });
  const format = base.formats["16x9"];
  assert.ok(format);
  return { ...base, formats: { "4x5": { ...format, w: 1080, h: 1350 } } };
};

describe("a film with only 4:5", () => {
  const beats = { b1: beat("b1", { cues: { stamp: { t: 1, formats: { "4x5": { t: 1.5 } } } } }) };

  test("counts its cues in 4:5 frames, at 4:5's own time", () => {
    const { table, issues } = buildCues({ film: alone(), beats, words: [] });
    assert.deepEqual(issues, []);
    const [stamp] = table.cues;
    assert.deepEqual(
      [stamp?.name, stamp?.t, stamp?.formats, stamp?.frames],
      ["stamp", 1, { "4x5": 1.5 }, { "4x5": 45 }],
    );
  });

  test("passes the cue check", () => {
    const { table } = buildCues({ film: alone(), beats, words: [] });
    assert.equal(checkCueRange({ film: alone(), table }).ok, true);
  });
});
