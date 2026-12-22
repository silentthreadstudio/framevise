/** The resolver takes any list of mark sources: a new kind of source is added without editing it. */
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { type MarkSource, resolveCues } from "../../src/cues/index.ts";
import { beat, beatRef, film } from "./film.ts";

/** A made-up kind: a metronome that beats every half second and cannot place beat 99. */
const metronome: MarkSource = {
  marks: new Map([
    ["click:1", 0.5],
    ["click:2", 1],
  ]),
  missing: (mark) =>
    mark === "click:99" ? { rule: "unknown-mark", why: "the metronome stopped" } : undefined,
};

const resolve = (mark: string, sources: MarkSource[] = [metronome]) =>
  resolveCues({
    film: film([beatRef("b1", 2)], { formats: ["16x9"] }),
    beats: { b1: beat("b1", { cues: { hit: { mark, offset: 0.1 } } }) },
    sources,
  });

describe("mark sources", () => {
  test("a made-up source's mark is in the table and times a cue", () => {
    const { table, issues } = resolve("click:2");
    assert.deepEqual(issues, []);
    assert.deepEqual(table.marks["click:1"], { t: 0.5, frames: { "16x9": 15 } });
    assert.deepEqual(table.cues[0]?.frames, { "16x9": 33 });
  });

  test("a source gives its own reason for a mark it cannot place", () => {
    const { issues } = resolve("click:99");
    assert.deepEqual(
      issues.map((i) => [i.rule, i.path, i.message]),
      [["unknown-mark", "/cues/hit", '"click:99": the metronome stopped']],
    );
  });

  test("with no source only beat cues place marks, and another mark is refused", () => {
    const { table, issues } = resolve("click:1", []);
    assert.deepEqual(table.marks, {});
    assert.deepEqual(
      issues.map((i) => i.message),
      ['"click:1" names a mark no source of the film emits'],
    );
  });

  test("the marks of every source join the table in the order listed", () => {
    const other: MarkSource = { marks: new Map([["tick:1", 0.25]]), missing: () => undefined };
    const { table, issues } = resolve("tick:1", [metronome, other]);
    assert.deepEqual(issues, []);
    assert.deepEqual(Object.keys(table.marks), ["click:1", "click:2", "tick:1"]);
  });
});
