import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { Beat, SfxEvent } from "@framevise/spec";
import { buildCues, parseWords, toFrame, type Word } from "../../src/cues/index.ts";
import { beat, beatRef, film, VOICE } from "./film.ts";

/**
 * Three beats: b1 plays take 0-4.4 s from 0.4 s, b2 has no voice, b3 (film 7 s) plays take
 * 4.4-9 s from 0.2 s. So a take time w lands at 0.4 + w in b1, and at 7.2 + (w - 4.4) in b3.
 */
const threeBeats = () =>
  film([
    beatRef("b1", 5, { slice: [0, 4.4], at: 0.4 }),
    beatRef("b2", 2),
    beatRef("b3", 6, { slice: [4.4, 9], at: 0.2 }),
  ]);

const words: Word[] = [
  { id: "w0", text: "There's", start: 0.32, end: 0.72 },
  { id: "w1", text: "queue", start: 4.4, end: 4.8 },
  { id: "w2", text: "edge", start: 4.3995, end: 4.4 },
  { id: "w3", text: "cut", start: 12, end: 12.4 },
];

const sfx = (id: string, at: SfxEvent["at"]): SfxEvent => ({
  id,
  at,
  asset: "sfx-1",
  gainDb: -6,
  kind: "accent",
  what: "a test effect",
});

/** Resolves the film with the given beats; every other beat of the film is read as empty. */
const build = (beats: Beat[], f = threeBeats()) =>
  buildCues({
    film: f,
    beats: Object.fromEntries([
      ...f.beats.map((r) => [r.id, beat(r.id, {})] as const),
      ...beats.map((b) => [b.id, b] as const),
    ]),
    words,
  });

describe("the voice's marks", () => {
  test("a listed voice builds the same cue table as the old voice driver", () => {
    const old = film([beatRef("b1", 5, { slice: [0, 4.4], at: 0.4 })]);
    const { timeline, ...rest } = old;
    const listed = { ...rest, sources: [{ id: "voice", ...VOICE }] };
    const beats = [beat("b1", { triggers: { w: { mark: "voice:w0.start" } } })];
    assert.equal(timeline?.driver.kind, "voice");
    assert.equal(JSON.stringify(build(beats, listed)), JSON.stringify(build(beats, old)));
  });

  test("places each word's start and end through the slice that plays it", () => {
    const { table } = build([]);
    assert.deepEqual(table.marks["voice:w0.start"], {
      t: 0.72,
      frames: { "16x9": 22, "9x16": 22, "1x1": 22 },
    });
    assert.equal(table.marks["voice:w0.end"]?.frames["16x9"], 34); // 1.12 s
    assert.equal(table.marks["voice:w1.start"]?.frames["16x9"], 216); // 7.2 s, in b3
    assert.equal(table.marks["voice:w1.end"]?.frames["16x9"], 228); // 7.6 s
  });

  test("a word starting within 1 ms before a rounded slice start belongs to that slice", () => {
    const t = build([]).table.marks["voice:w2.start"]?.t ?? Number.NaN;
    assert.ok(Math.abs(t - 7.1995) < 1e-9, `w2 placed at ${t}, not in b3`);
  });

  test("a word no slice plays emits no mark", () => {
    assert.equal(build([]).table.marks["voice:w3.start"], undefined);
  });

  test("a film with no voice places no voice marks", () => {
    const authored = film([beatRef("b1", 5, { slice: [0, 4.4], at: 0.4 })], {
      driver: { kind: "authored" },
    });
    const { table, issues } = build([beat("b1", { cues: { open: { t: 1 } } })], authored);
    assert.deepEqual(table.marks, {});
    assert.equal(table.cues[0]?.frames["16x9"], 30);
    assert.deepEqual(issues, []);
  });
});

describe("the cue table", () => {
  test("resolves triggers, cues and sfx to film frames, in beat order", () => {
    const { table, issues } = build([
      beat("b3", {
        triggers: { queue: { mark: "voice:w1.start" } },
        cues: { settle: { t: 1 }, flip: [{ t: 0 }, { t: 0.5 }] },
        sfx: [sfx("hit", { mark: "beat:b1.cue:stamp", offset: 0.1 })],
      }),
      beat("b1", { cues: { stamp: { mark: "voice:w0.end", offset: 0.1 } } }),
    ]);
    assert.deepEqual(issues, []);
    assert.deepEqual(
      table.cues.map((c) => [c.beat, c.kind, c.name, c.index, c.frames["16x9"]]),
      [
        ["b1", "cue", "stamp", undefined, 37], // 1.12 + 0.1 = 1.22 s
        ["b3", "trigger", "queue", undefined, 216], // the word itself
        ["b3", "cue", "settle", undefined, 240], // b3 starts at 7 s
        ["b3", "cue", "flip", 0, 210],
        ["b3", "cue", "flip", 1, 225],
        ["b3", "sfx", "hit", undefined, 40], // the stamp plus 0.1 s = 1.32 s
      ],
    );
  });

  test("gives a frame for each format the film declares, and only those", () => {
    const f = film([beatRef("b1", 5)], { formats: ["16x9", "1x1"] });
    const { table } = build([beat("b1", { cues: { open: { t: 2 } } })], f);
    assert.deepEqual(table.cues[0]?.frames, { "16x9": 60, "1x1": 60 });
  });

  test("snaps at the film's frame rate", () => {
    const f = film([beatRef("b1", 5)], { fps: 24 });
    const { table } = build([beat("b1", { cues: { open: { t: 2.5 } } })], f);
    assert.equal(table.cues[0]?.frames["9x16"], 60);
  });
});

describe("cue times per format", () => {
  /** The hash map's b6 sum: 0.92 s in 16:9, 1.12 s in 9:16 and 1:1. Here in b2, from 5 s. */
  const typeSum = { t: 0.92, formats: { "9x16": { t: 1.12 }, "1x1": { t: 1.12 } } };

  test("each format lands on the frame of its own time", () => {
    const { table, issues } = build([beat("b2", { cues: { typeSum } })]);
    assert.deepEqual(issues, []);
    const cue = table.cues[0];
    assert.equal(cue?.t, 5.92, "the single time");
    assert.deepEqual(cue?.formats, { "9x16": 5 + 1.12, "1x1": 5 + 1.12 });
    assert.deepEqual(cue?.frames, { "16x9": 178, "9x16": 184, "1x1": 184 }); // 177.6, 183.6
  });

  test("a format the map leaves out keeps the single time; an undeclared one is ignored", () => {
    const f = film(threeBeats().beats, { formats: ["16x9", "9x16"] });
    const { table } = build(
      [beat("b2", { cues: { c: { t: 1, formats: { "1x1": { t: 2 } } } } })],
      f,
    );
    assert.deepEqual(table.cues[0], {
      beat: "b2",
      kind: "cue",
      name: "c",
      t: 6,
      frames: { "16x9": 180, "9x16": 180 },
    });
  });

  test("a format's time may be a mark", () => {
    const cue = { mark: "voice:w0.start", formats: { "1x1": { mark: "voice:w0.end" } } };
    const { table } = build([beat("b1", { cues: { cue } })]);
    assert.deepEqual(table.cues[0]?.frames, { "16x9": 22, "9x16": 22, "1x1": 34 }); // 0.72, 1.12 s
  });

  test("a time that references the cue moves with it in each format", () => {
    const { table, issues } = build([
      beat("b2", { cues: { typeSum } }),
      beat("b3", {
        cues: { echo: { mark: "beat:b2.cue:typeSum", offset: 0.5 } },
        sfx: [sfx("keys", { mark: "beat:b2.cue:typeSum" })],
      }),
    ]);
    assert.deepEqual(issues, []);
    assert.deepEqual(
      table.cues.map((c) => [c.beat, c.name, c.frames]),
      [
        ["b2", "typeSum", { "16x9": 178, "9x16": 184, "1x1": 184 }],
        ["b3", "echo", { "16x9": 193, "9x16": 199, "1x1": 199 }], // 6.42, 6.62 s
        ["b3", "keys", { "16x9": 178, "9x16": 184, "1x1": 184 }],
      ],
    );
  });

  test("a cue inheriting times per format adds its own for another format", () => {
    const { table, issues } = build([
      beat("b2", { cues: { src: { t: 0.5, formats: { "9x16": { t: 1 } } } } }),
      beat("b3", {
        cues: { dst: { mark: "beat:b2.cue:src", offset: 0.5, formats: { "1x1": { t: 0 } } } },
      }),
    ]);
    assert.deepEqual(issues, []);
    assert.deepEqual(
      table.cues.map((c) => [c.name, c.frames]),
      [
        ["src", { "16x9": 165, "9x16": 180, "1x1": 165 }], // 5.5, 6 s
        ["dst", { "16x9": 180, "9x16": 195, "1x1": 210 }], // 6, 6.5 (inherited), 7 s (its own)
      ],
    );
  });

  test("a format's time that references a per-format cue reads it in that format", () => {
    const src = { mark: "beat:b2.cue:src" };
    const { table, issues } = build([
      beat("b2", { cues: { src: { t: 0.5, formats: { "9x16": { t: 1 } } } } }),
      beat("b3", { cues: { dst: { t: 3, formats: { "9x16": src, "1x1": src } } } }),
    ]);
    assert.deepEqual(issues, []);
    assert.deepEqual(table.cues[1]?.frames, { "16x9": 300, "9x16": 180, "1x1": 165 });
  });

  test("a format's time that leads back to its own cue is one cycle, there", () => {
    const { table, issues } = build([
      beat("b1", { cues: { c: { t: 1, formats: { "9x16": { mark: "beat:b1.cue:c" } } } } }),
    ]);
    assert.deepEqual(
      issues.map((i) => [i.rule, i.file, i.path]),
      [["mark-cycle", "beats/b1/beat.json", "/cues/c/formats/9x16"]],
    );
    assert.deepEqual(table.cues, []);
  });

  test("a cycle across beats through a format's time is caught", () => {
    const { table, issues } = build([
      beat("b1", { cues: { a: { t: 1, formats: { "1x1": { mark: "beat:b3.cue:z" } } } } }),
      beat("b3", { cues: { z: { mark: "beat:b1.cue:a", offset: 0.1 } } }),
    ]);
    assert.ok(issues.length > 0);
    assert.deepEqual(new Set(issues.map((i) => i.rule)), new Set(["mark-cycle"]));
    assert.deepEqual(table.cues, []);
  });

  test("a format's time that names a list cue is a list-cue issue there", () => {
    const { issues } = build([
      beat("b1", {
        cues: {
          l: [{ t: 1 }, { t: 2 }],
          c: { t: 1, formats: { "9x16": { mark: "beat:b1.cue:l" } } },
        },
      }),
    ]);
    assert.deepEqual(
      issues.map((i) => [i.rule, i.file, i.path]),
      [["list-cue", "beats/b1/beat.json", "/cues/c/formats/9x16"]],
    );
  });

  test("escapes the cue name in a format's time's pointer", () => {
    const { issues } = build([
      beat("b1", { cues: { "a/b~c": { t: 1, formats: { "9x16": { mark: "voice:w99.start" } } } } }),
    ]);
    assert.deepEqual(
      issues.map((i) => i.path),
      ["/cues/a~1b~0c/formats/9x16"],
    );
  });

  test("a format's time that cannot resolve is reported there, and the cue stays out", () => {
    const { table, issues } = build([
      beat("b1", { cues: { c: { t: 1, formats: { "9x16": { mark: "voice:w99.start" } } } } }),
    ]);
    assert.deepEqual(
      issues.map((i) => [i.rule, i.file, i.path]),
      [["unknown-mark", "beats/b1/beat.json", "/cues/c/formats/9x16"]],
    );
    assert.deepEqual(table.cues, []);
  });
});

describe("snapping a time to a frame", () => {
  test("goes to the nearest frame", () => {
    assert.equal(toFrame(11.13, 30), 334); // 333.9
    assert.equal(toFrame(0.049, 30), 1); // 1.47
  });

  test("sends a tie up, whatever the float noise", () => {
    assert.equal(toFrame(0.05, 30), 2); // 1.5000000000000002
    assert.equal(toFrame(1 / 60, 30), 1); // 0.5
    assert.equal(toFrame(5.1, 30), 153); // 152.99999999999997
  });
});

describe("references that cannot resolve", () => {
  const issuesOf = (beats: Beat[], f = threeBeats()) =>
    build(beats, f).issues.map((i) => [i.rule, i.file, i.path]);

  test("a voice mark for a word the take does not hold", () => {
    assert.deepEqual(issuesOf([beat("b1", { triggers: { gone: { mark: "voice:w99.start" } } })]), [
      ["unknown-mark", "beats/b1/beat.json", "/triggers/gone"],
    ]);
  });

  test("a word no slice plays, named in the message", () => {
    const { issues } = build([beat("b3", { triggers: { cut: { mark: "voice:w3.start" } } })]);
    assert.deepEqual(
      issues.map((i) => [i.rule, i.path, i.message]),
      [["unplaced-word", "/triggers/cut", `"voice:w3.start": no beat's voice slice plays it`]],
    );
  });

  test("a word two overlapping slices both play", () => {
    const overlapping = film([
      beatRef("b1", 5, { slice: [0, 4.4], at: 0 }),
      beatRef("b2", 5, { slice: [0, 2], at: 0 }),
    ]);
    const { issues } = build(
      [beat("b1", { cues: { x: { mark: "voice:w0.start" } } })],
      overlapping,
    );
    assert.deepEqual(
      issues.map((i) => [i.rule, i.message]),
      [["unplaced-word", `"voice:w0.start": the voice slices of "b1" and "b2" both play it`]],
    );
  });

  test("a mark from a driver that has not landed (music, footage, data, capture)", () => {
    assert.deepEqual(issuesOf([beat("b1", { cues: { bar: { mark: "music:bar9.beat1" } } })]), [
      ["unknown-mark", "beats/b1/beat.json", "/cues/bar"],
    ]);
  });

  test("a beat cue that no beat declares, including one named like an Object key", () => {
    assert.deepEqual(
      issuesOf([
        beat("b1", {
          cues: { a: { mark: "beat:b3.cue:missing" }, b: { mark: "beat:b1.cue:constructor" } },
        }),
      ]),
      [
        ["unknown-mark", "beats/b1/beat.json", "/cues/a"],
        ["unknown-mark", "beats/b1/beat.json", "/cues/b"],
      ],
    );
  });

  test("a beat cue that lists several times", () => {
    assert.deepEqual(
      issuesOf([
        beat("b1", {
          cues: { flip: [{ t: 0 }, { t: 1 }] },
          sfx: [sfx("hit", { mark: "beat:b1.cue:flip" })],
        }),
      ]),
      [["list-cue", "beats/b1/beat.json", "/sfx/0/at"]],
    );
  });

  test("cues that lead back to themselves, reported once", () => {
    assert.deepEqual(
      issuesOf([
        beat("b1", {
          cues: { a: { mark: "beat:b1.cue:b" }, b: { mark: "beat:b1.cue:a" } },
        }),
      ]),
      [["mark-cycle", "beats/b1/beat.json", "/cues/b"]],
    );
  });

  test("a broken cue other beats reference is reported once, where it is written", () => {
    const { table, issues } = build([
      beat("b1", { cues: { stamp: { mark: "voice:w99.end" } } }),
      beat("b3", { sfx: [sfx("hit", { mark: "beat:b1.cue:stamp" })] }),
    ]);
    assert.deepEqual(
      issues.map((i) => [i.rule, i.file, i.path]),
      [["unknown-mark", "beats/b1/beat.json", "/cues/stamp"]],
    );
    assert.deepEqual(table.cues, [], "a cue that cannot resolve stays out of the table");
  });
});

describe("reading the words file", () => {
  test("reads E-words.json's shape and ignores extra keys", () => {
    assert.deepEqual(
      parseWords([{ id: "w0", text: "There's", start: 0, end: 0.32, beat: "b01" }]),
      [{ id: "w0", text: "There's", start: 0, end: 0.32 }],
    );
  });

  test("refuses what is not a list of words", () => {
    assert.throws(() => parseWords({ words: [] }), /array/);
    assert.throws(() => parseWords([{ text: "a", start: 0, end: 1 }]), /word 0/);
    assert.throws(
      () => parseWords([{ id: "w0", text: "a", start: 1, end: 0.5 }]),
      /end not before start/,
    );
    assert.throws(() => parseWords([{ id: "w0", text: "a", start: "0", end: 1 }]), /finite/);
    assert.throws(
      () =>
        parseWords([
          { id: "w0", text: "a", start: 0, end: 1 },
          { id: "w0", text: "b", start: 1, end: 2 },
        ]),
      /used twice/,
    );
  });
});
