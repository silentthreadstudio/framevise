/** Edge cases of the cue table, from the verifier's probes (P1-P10). */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { CueTime } from "@framevise/spec";
import { buildCues, parseWords, placeVoice, toFrame } from "../../src/cues/index.ts";
import { beat, beatRef, film } from "./film.ts";

const rules = (issues: readonly { rule: string }[]) => issues.map((i) => i.rule);

test("P1 a word on the boundary of two adjacent slices is placed once, in the later slice", () => {
  const f = film([
    beatRef("a", 2, { slice: [0, 1], at: 0 }),
    beatRef("b", 2, { slice: [1, 2], at: 0.5 }),
  ]);
  const v = placeVoice(f, [{ id: "w", text: "x", start: 1, end: 1.2 }]);
  assert.equal(v.unplaced.size, 0);
  assert.equal(v.marks.get("voice:w.start"), 2.5);
});

test("P2 self-referencing and two-step cue cycles give one mark-cycle issue each", () => {
  const f = film([beatRef("a", 2), beatRef("b", 2)]);
  const beats = {
    a: beat("a", { cues: { self: { mark: "beat:a.cue:self" }, x: { mark: "beat:b.cue:y" } } }),
    b: beat("b", { cues: { y: { mark: "beat:a.cue:x" } } }),
  };
  const { table, issues } = buildCues({ film: f, beats, words: [] });
  assert.deepEqual(rules(issues), ["mark-cycle", "mark-cycle"]);
  assert.equal(table.cues.length, 0);
});

test("P3 a long acyclic chain of cue references resolves (depth 2000)", () => {
  const n = 2000;
  const cues: Record<string, CueTime> = { c0: { t: 0.5 } };
  for (let i = 1; i < n; i++) cues[`c${i}`] = { mark: `beat:a.cue:c${i - 1}`, offset: 0.001 };
  const { table, issues } = buildCues({
    film: film([beatRef("a", 10)]),
    beats: { a: beat("a", { cues }) },
    words: [],
  });
  assert.deepEqual(issues, []);
  const last = table.cues.find((c) => c.name === `c${n - 1}`);
  assert.ok(last && Math.abs(last.t - (0.5 + (n - 1) * 0.001)) < 1e-9);
});

test("P4 names like Object keys never resolve through Object.prototype", () => {
  const beats = {
    a: beat("a", {
      triggers: {
        x: { mark: "beat:a.cue:constructor" },
        y: { mark: "beat:toString.cue:x" },
        z: { mark: "voice:__proto__.start" },
      },
    }),
  };
  const { issues, table } = buildCues({ film: film([beatRef("a", 2)]), beats, words: [] });
  assert.deepEqual(rules(issues), ["unknown-mark", "unknown-mark", "unknown-mark"]);
  assert.equal(table.cues.length, 0);
});

test("P5 a word id holding dots resolves, with a negative offset", () => {
  const f = film([beatRef("a", 3, { slice: [0, 3], at: 0.25 })]);
  const words = parseWords([{ id: "w.1.x", text: "hi", start: 1, end: 1.5 }]);
  const beats = { a: beat("a", { triggers: { t: { mark: "voice:w.1.x.end", offset: -0.1 } } }) };
  const { issues, table } = buildCues({ film: f, beats, words });
  assert.deepEqual(issues, []);
  const [cue] = table.cues;
  assert.ok(cue && Math.abs(cue.t - 1.65) < 1e-9);
  assert.equal(cue.frames["16x9"], toFrame(1.65, 30));
});

test("P6 a word two overlapping slices play is an unplaced-word issue, not a silent pick", () => {
  const f = film([
    beatRef("a", 2, { slice: [0, 2], at: 0 }),
    beatRef("b", 2, { slice: [1, 3], at: 0 }),
  ]);
  const beats = { a: beat("a", { triggers: { t: { mark: "voice:w.start" } } }), b: beat("b", {}) };
  const words = [{ id: "w", text: "x", start: 1.5, end: 1.6 }];
  assert.deepEqual(rules(buildCues({ film: f, beats, words }).issues), ["unplaced-word"]);
});

test("P7 a cue name holding / and ~ gets an escaped JSON Pointer", () => {
  const beats = { a: beat("a", { triggers: { "a/b~c": { mark: "voice:nope.start" } } }) };
  const { issues } = buildCues({ film: film([beatRef("a", 2)]), beats, words: [] });
  assert.equal(issues[0]?.path, "/triggers/a~1b~0c");
});

test("P8 parseWords refuses junk", () => {
  const junk: unknown[] = [
    null,
    {},
    [null],
    [{ id: "", text: "", start: 0, end: 0 }],
    [{ id: "a", text: "x", start: 1, end: 0 }],
    [{ id: "a", text: "x", start: Number.NaN, end: 1 }],
    [
      { id: "a", text: "x", start: 0, end: 1 },
      { id: "a", text: "y", start: 1, end: 2 },
    ],
  ];
  for (const bad of junk) assert.throws(() => parseWords(bad));
});

test("P9 a film beat missing from the beats record is an unknown-beat issue", () => {
  const f = film([beatRef("a", 2), beatRef("b", 2)]);
  const beats = { a: beat("a", { triggers: { t: { t: 1 } } }) };
  const { issues, table } = buildCues({ film: f, beats, words: [] });
  assert.deepEqual(
    issues.map((i) => [i.rule, i.file, i.path]),
    [["unknown-beat", "beats/b/beat.json", ""]],
  );
  assert.deepEqual(
    table.cues.map((c) => [c.beat, c.name]),
    [["a", "t"]],
  );
});

test("P10 a cue before film 0 resolves to a negative frame with no issue (T15 flags it)", () => {
  const f = film([beatRef("a", 2, { slice: [0, 2], at: 0 })]);
  const beats = { a: beat("a", { triggers: { t: { mark: "voice:w.start", offset: -1 } } }) };
  const words = [{ id: "w", text: "x", start: 0.1, end: 0.2 }];
  const { issues, table } = buildCues({ film: f, beats, words });
  assert.deepEqual(issues, []);
  const [cue] = table.cues;
  assert.ok(cue && Math.abs(cue.t + 0.9) < 1e-9);
  assert.equal(cue.frames["16x9"], -27);
});
