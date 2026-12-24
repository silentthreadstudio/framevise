import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { Beat, BeatFilm, CueTime, FormatId } from "@framevise/spec";
import { checkCueRange, checkSync } from "../../src/checks/cues.ts";
import { buildCues, type Word } from "../../src/cues/index.ts";
import { beat, beatRef, film, VOICE } from "../cues/film.ts";

/** One 3 s beat playing the take from 0.5 s: "the hook" at 0.2-0.6 s of the take, "lands" at 1.0. */
const FILM: BeatFilm = film([beatRef("b1", 3, { slice: [0, 2], at: 0.5 })]);
const WORDS: Word[] = [
  { id: "w1", text: "the", start: 0.2, end: 0.35 },
  { id: "w2", text: "hook", start: 0.4, end: 0.6 },
  { id: "w3", text: "lands", start: 1.0, end: 1.4 },
];

/** A spoken beat, "b1" above, then a drawn one that plays no words. */
function twoBeats(triggers: {
  b1?: Record<string, CueTime>;
  b2?: Record<string, CueTime>;
  cues?: Beat["cues"];
}) {
  const f = film([beatRef("b1", 3, { slice: [0, 2], at: 0.5 }), beatRef("b2", 2)]);
  const beats = {
    b1: beat("b1", { triggers: triggers.b1 ?? {}, cues: triggers.cues ?? {} }),
    b2: beat("b2", { triggers: triggers.b2 ?? {} }),
  };
  const { table, issues } = buildCues({ film: f, beats, words: WORDS });
  assert.deepEqual(issues, []);
  return { film: f, beats, table, words: WORDS };
}

function sync(triggers: Record<string, CueTime>) {
  const beats: Record<string, Beat> = { b1: beat("b1", { triggers }) };
  const { table, issues } = buildCues({ film: FILM, beats, words: WORDS });
  assert.deepEqual(issues, []);
  return checkSync({ film: FILM, table, words: WORDS });
}

describe("checkSync", () => {
  test("passes triggers on their words, by a word run's start or a name's end", () => {
    const r = sync({
      "the hook": { t: 0.7 }, // "the" starts at 0.5 + 0.2
      lands: { mark: "voice:w3.start" },
      "lands ends": { t: 1.9 },
      "voice ends": { t: 2.5 }, // the slice's end: 0.5 + 2
    });
    assert.equal(r.kind, "sync");
    assert.ok(r.ok, JSON.stringify(r.findings));
    assert.equal(r.findings.length, 4);
    assert.match(r.findings[0]?.message ?? "", /16x9 0, 9x16 0, 1x1 0 frames/);
  });

  test("one frame off passes; two frames off fails in every format", () => {
    const r = sync({ hook: { t: 0.9 + 1 / 30 }, lands: { t: 1.5 + 2 / 30 } });
    assert.deepEqual(
      r.findings.map((f) => [f.subject, f.ok]),
      [
        ['b1 "hook"', true],
        ['b1 "lands"', false],
      ],
    );
    assert.match(r.findings[1]?.message ?? "", /16x9 \+2, 9x16 \+2, 1x1 \+2 frames from its word/);
    assert.equal(r.ok, false);
  });

  test("a trigger no word spells fails", () => {
    const r = sync({ coat: { t: 1 } });
    assert.deepEqual(r.findings, [
      { ok: false, subject: 'b1 "coat"', message: "no word in the beat spells this trigger" },
    ]);
  });

  test("judges beat by beat: a spoken beat passes beside a drawn one", () => {
    const r = checkSync(twoBeats({ b1: { hook: { t: 0.9 } }, b2: { drop: { t: 1 } } }));
    assert.deepEqual(
      r.findings.map((f) => [f.subject, f.ok]),
      [
        ['b1 "hook"', true],
        ['b2 "drop"', null],
      ],
    );
    assert.equal(r.findings[1]?.message, "not judged: the beat plays no words");
    assert.equal(r.ok, false);
  });

  test("fails a misspelt trigger in a beat with words, beside a drawn one", () => {
    const r = checkSync(twoBeats({ b1: { hok: { t: 0.9 } }, b2: { drop: { t: 1 } } }));
    assert.deepEqual(
      r.findings.map((f) => f.ok),
      [false, null],
    );
  });

  test("does not judge a trigger timed from a mark that is not a word", () => {
    const base = twoBeats({ b1: { hook: { t: 0.9 } }, cues: { tap: { t: 1 } } });
    // No source emits such a mark yet, so the table is built without it and the beat carries it.
    const beats = {
      ...base.beats,
      b1: beat("b1", {
        triggers: { hook: { mark: "beat:b1.cue:tap" } },
        cues: { tap: { mark: "demo:click" } },
      }),
    };
    const r = checkSync({ ...base, beats });
    assert.deepEqual(
      r.findings.map((f) => [f.ok, f.message]),
      [[null, 'not judged: timed from "demo:click", which is not a word']],
    );
  });

  test("takes the matching word nearest the trigger", () => {
    const words: Word[] = [...WORDS, { id: "w4", text: "hook", start: 1.8, end: 1.95 }];
    const beats = { b1: beat("b1", { triggers: { hook: { t: 2.3 } } }) };
    const { table } = buildCues({ film: FILM, beats, words });
    assert.ok(checkSync({ film: FILM, table, words }).ok);
  });

  test("takes the matching word nearest the trigger's time in each format", () => {
    // "hook" is said at 0.9 s and again at 2.3 s; the trigger's cue moves to 2.3 s in 9:16 only.
    const words: Word[] = [...WORDS, { id: "w4", text: "hook", start: 1.8, end: 1.95 }];
    const beats = {
      b1: beat("b1", {
        triggers: { hook: { mark: "beat:b1.cue:hang" } },
        cues: { hang: { t: 0.9, formats: { "9x16": { t: 2.3 } } } },
      }),
    };
    const { table, issues } = buildCues({ film: FILM, beats, words });
    assert.deepEqual(issues, []);
    const r = checkSync({ film: FILM, table, words });
    assert.ok(r.ok, JSON.stringify(r.findings));
    assert.match(r.findings[0]?.message ?? "", /16x9 0, 9x16 0, 1x1 0 frames/);
  });
});

describe("checkCueRange", () => {
  function range(cues: Beat["cues"]) {
    const beats = { b1: beat("b1", { cues }) };
    const { table, issues } = buildCues({ film: FILM, beats, words: WORDS });
    assert.deepEqual(issues, []);
    return checkCueRange({ film: FILM, table });
  }

  test("passes cues inside the film, its very end included", () => {
    const r = range({ open: { t: 0 }, close: { t: 3 } });
    assert.deepEqual(r, {
      kind: "cue-range",
      ok: true,
      findings: [{ ok: true, subject: "every cue", message: "2 cues inside the film's 0-3 s" }],
    });
  });

  test("flags a cue before 0 s and one after the film's end", () => {
    const r = range({
      early: { mark: "voice:w1.start", offset: -1 },
      late: [{ t: 1 }, { t: 3.2 }],
    });
    assert.equal(r.ok, false);
    assert.deepEqual(
      r.findings.map((f) => [f.subject, f.message]),
      [
        ['b1 cue "early"', "resolves to -0.3 s, outside the film's 0-3 s"],
        ['b1 cue "late"[1]', "resolves to 3.2 s, outside the film's 0-3 s"],
      ],
    );
  });

  test("flags a cue whose time in one format falls outside the film", () => {
    const r = range({ type: { t: 2, formats: { "16x9": { t: 2.5 }, "9x16": { t: 3.2 } } } });
    assert.equal(r.ok, false);
    assert.deepEqual(
      r.findings.map((f) => [f.subject, f.message]),
      [['b1 cue "type"', "resolves to 3.2 s in 9x16, outside the film's 0-3 s"]],
    );
  });

  test("passes a single time outside the film when every format names its own time", () => {
    const at1 = { t: 1 };
    const r = range({ type: { t: 3.5, formats: { "16x9": at1, "9x16": at1, "1x1": at1 } } });
    assert.ok(r.ok, JSON.stringify(r.findings));
  });

  test("flags a single time outside the film that a format without its own time plays", () => {
    const r = range({ type: { t: 3.5, formats: { "16x9": { t: 1 }, "9x16": { t: 1 } } } });
    assert.deepEqual(
      r.findings.map((f) => [f.subject, f.message]),
      [['b1 cue "type"', "resolves to 3.5 s, outside the film's 0-3 s"]],
    );
  });

  describe("against the formats the film declares", () => {
    /** The cue range of one cue `x` in a film that declares only `formats`. */
    function rangeIn(formats: FormatId[], x: Beat["cues"][string]) {
      const f = film([beatRef("b1", 3, { slice: [0, 2], at: 0.5 })], { formats });
      const { table, issues } = buildCues({
        film: f,
        beats: { b1: beat("b1", { cues: { x } }) },
        words: WORDS,
      });
      assert.deepEqual(issues, []);
      return checkCueRange({ film: f, table });
    }

    test("passes a 16x9-only film whose cue overrides 16x9", () => {
      assert.ok(rangeIn(["16x9"], { t: 3.5, formats: { "16x9": { t: 1 } } }).ok);
    });

    test("flags a 16x9-only film whose cue overrides only an undeclared format", () => {
      const r = rangeIn(["16x9"], { t: 3.5, formats: { "9x16": { t: 1 } } });
      assert.deepEqual(
        r.findings.map((f) => f.message),
        ["resolves to 3.5 s, outside the film's 0-3 s"],
      );
    });

    test("passes when both declared formats override it and 1x1 is undeclared", () => {
      const r = rangeIn(["16x9", "9x16"], {
        t: -1,
        formats: { "16x9": { t: 1 }, "9x16": { t: 1 } },
      });
      assert.ok(r.ok, JSON.stringify(r.findings));
    });

    test("still flags an override outside the film, in its format", () => {
      const r = rangeIn(["16x9", "9x16"], {
        t: 3.5,
        formats: { "16x9": { t: 1 }, "9x16": { t: 3.2 } },
      });
      assert.deepEqual(
        r.findings.map((f) => f.message),
        ["resolves to 3.2 s in 9x16, outside the film's 0-3 s"],
      );
    });
  });
});

describe("`voice ends` with a voice in two pieces", () => {
  test("is where the last of them stops", () => {
    const f = film([
      {
        ...beatRef("b1", 4),
        plays: [
          {
            source: "voice",
            segments: [
              { from: 0, to: 1, at: 0 },
              { from: 1, to: 2, at: 2 },
            ],
          },
        ],
      },
    ]);
    const beats = { b1: beat("b1", { triggers: { "voice ends": { t: 3 } } }) };
    const { table, issues } = buildCues({ film: f, beats, words: WORDS });
    assert.deepEqual(issues, []);
    const r = checkSync({ film: f, table, words: WORDS });
    assert.ok(r.ok, JSON.stringify(r.findings));
  });
});

describe("a trigger on a second voice's word", () => {
  test("is judged against that voice's own word", () => {
    const listed = [
      { id: "voice", ...VOICE },
      { id: "host", ...VOICE, take: "take-2", words: "host.json" },
    ];
    const { timeline: _, ...spec } = film([
      {
        ...beatRef("b1", 4),
        plays: [
          { source: "voice", segments: [{ from: 0, to: 2, at: 0 }] },
          { source: "host", segments: [{ from: 0, to: 1, at: 2 }] },
        ],
      },
    ]);
    const f: BeatFilm = { ...spec, sources: listed };
    // Both voices number their words from w1: "there" is at 2.5 s of the film, "the" at 0.2 s.
    const words: Word[] = [
      ...WORDS,
      { id: "w1", text: "there", start: 0.5, end: 0.8, source: "host" },
    ];
    const beats = { b1: beat("b1", { triggers: { there: { t: 2.5 } } }) };
    const { table, issues } = buildCues({ film: f, beats, words });
    assert.deepEqual(issues, []);
    const r = checkSync({ film: f, table, words });
    assert.deepEqual(
      r.findings.map((x) => x.ok),
      [true],
    );
  });
});
