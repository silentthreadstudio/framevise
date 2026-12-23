/** What the resolver refuses of a film that would cost the engine far more than it holds. */
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, describe, test } from "node:test";
import type { Beat, CueTime, SfxEvent } from "@framevise/spec";
import { checkReadingTime } from "../../src/checks/reading.ts";
import { buildCues, parseWords, placeVoice } from "../../src/cues/index.ts";
import { checkOutputs } from "../../src/process/outputs.ts";
import { scratch } from "../media/fixtures.ts";
import { beat, beatRef, film } from "./film.ts";

const one = () => film([beatRef("b1", 2)], { driver: { kind: "authored" } });
const build = (parts: Partial<Pick<Beat, "triggers" | "cues" | "sfx">>) =>
  buildCues({ film: one(), beats: { b1: beat("b1", parts) } });
const where = (issues: { rule: string; file: string; path: string }[]) =>
  issues.map((i) => [i.rule, i.file, i.path]);

describe("the file a miss names", () => {
  test("is the beat's own, from its dir", () => {
    const f = one();
    f.beats = [{ id: "b1", dur: 2, dir: "scenes/open/" }, beatRef("b2", 1)];
    f.beats.push({ id: "b3", dur: 1, dir: "scenes/last" });
    const { issues } = buildCues({
      film: f,
      beats: { b1: beat("b1", { cues: { a: { mark: "music:x" } } }) },
    });
    assert.deepEqual(where(issues), [
      ["unknown-mark", "scenes/open/beat.json", "/cues/a"],
      ["unknown-beat", "beats/b2/beat.json", ""],
      ["unknown-beat", "scenes/last/beat.json", ""],
    ]);
  });
});

describe("a name longer than 200 characters", () => {
  const long = "n".repeat(201);
  const cut = `${"n".repeat(24)}…${"n".repeat(15)}`;
  const sfx = {
    id: long,
    at: { t: 0 },
    asset: "a",
    gainDb: 0,
    kind: "accent",
    what: "x",
  } as SfxEvent;

  test("is refused once by its field, however often it is listed", () => {
    const times = Array.from({ length: 50 }, () => ({ t: 0 }));
    const { table, issues } = build({ cues: { [long]: times } });
    assert.deepEqual(where(issues), [["long-name", "beats/b1/beat.json", `/cues/${cut}`]]);
    assert.deepEqual(table.cues, []);
  });

  test("is refused as a trigger's, an effect's and a beat's", () => {
    assert.deepEqual(where(build({ triggers: { [long]: { t: 0 } }, sfx: [sfx] }).issues), [
      ["long-name", "beats/b1/beat.json", `/triggers/${cut}`],
      ["long-name", "beats/b1/beat.json", "/sfx/0/id"],
    ]);
    const f = one();
    f.beats = [{ id: long, dur: 2, dir: "beats/b1/" }];
    assert.deepEqual(where(buildCues({ film: f, beats: {} }).issues), [
      ["long-name", "film.json", "/beats/0/id"],
    ]);
  });

  test("of 200 characters is taken", () => {
    const { table, issues } = build({ cues: { ["n".repeat(200)]: { t: 0 } } });
    assert.deepEqual(issues, []);
    assert.equal(table.cues.length, 1);
  });
});

describe("a chain of cues timed from one another", () => {
  /** `n` cues, each timed from the next to be written (`back`) or from the one before. */
  const chain = (n: number, order: "back" | "forward") => {
    const cues: Record<string, CueTime> = {};
    for (let i = 0; i < n; i++) {
      const from = order === "back" ? i + 1 : i - 1;
      cues[`c${i}`] = from < 0 || from >= n ? { t: 0 } : { mark: `beat:b1.cue:c${from}` };
    }
    return cues;
  };

  for (const order of ["back", "forward"] as const) {
    test(`of 2000 resolves, written ${order}`, () => {
      const { table, issues } = build({ cues: chain(2000, order) });
      assert.deepEqual(issues, []);
      assert.equal(table.cues.length, 2000);
    });

    test(`of 30000 is refused by file and cue, written ${order}`, () => {
      const { issues } = build({ cues: chain(30_000, order) });
      assert.ok(issues.length > 0);
      for (const i of issues.slice(0, 100)) {
        assert.deepEqual([i.rule, i.file], ["long-chain", "beats/b1/beat.json"]);
        assert.match(i.path, /^\/cues\/c\d+$/);
        assert.match(i.message, /more than 2000 cues/);
      }
    });
  }

  test("counts the cues followed, whatever refers to the chain", () => {
    const cues = chain(2000, "forward");
    const over = build({ cues, triggers: { t: { mark: "beat:b1.cue:c1999" } } });
    assert.deepEqual(over.issues, []);
  });
});

describe("a table larger than 4 MiB", () => {
  test("is stopped while it is built, at the cue that passes it", () => {
    const times = Array.from({ length: 100_000 }, () => ({ t: 0 }));
    const { table, issues } = build({ cues: { a: times, b: times } });
    assert.equal(issues.length, 1);
    assert.deepEqual([issues[0]?.rule, issues[0]?.file], ["table-too-large", "beats/b1/beat.json"]);
    assert.match(issues[0]?.path ?? "", /^\/cues\/a\/\d+$/);
    assert.ok(table.cues.length < 60_000, `${table.cues.length} cues built`);
  });
});

describe("a list of misses", () => {
  const bad = (n: number) => Array.from({ length: n }, () => ({ mark: "nope:x" }));

  test("of 200,000 bad marks holds 100 and the number left out", () => {
    const { issues } = build({ cues: { a: bad(200_000) } });
    assert.equal(issues.length, 101);
    assert.equal(issues.at(-1)?.message, "and 199900 more are not listed: fix these first");
  });

  test("of long names holds 100 and the number left out", () => {
    const cues = Object.fromEntries(
      Array.from({ length: 300 }, (_, i) => [`${"n".repeat(201)}${i}`, { t: 0 }]),
    );
    assert.equal(build({ cues }).issues.length, 101);
  });

  test("cuts a long mark", () => {
    const { issues } = build({ cues: { a: { mark: `voice:${"n".repeat(100_000)}` } } });
    assert.ok((issues[0]?.message.length ?? 0) < 200, "the mark is repeated whole");
  });
});

describe("a word that many voice slices play", () => {
  const playing = (n: number) => {
    const slice = { slice: [0, 10] as [number, number], at: 0 };
    const beats = Array.from({ length: n }, (_, i) => beatRef(`b${i}`, 1, slice));
    return placeVoice(film(beats), [{ id: "w1", text: "a", start: 1, end: 2 }]).unplaced.get("w1");
  };

  test("names both of two", () => {
    assert.equal(playing(2), 'the voice slices of "b0" and "b1" both play it');
  });

  test("names the first two and how many more", () => {
    assert.equal(playing(9000), 'the voice slices of "b0", "b1" and 8998 more all play it');
  });
});

describe("a words file", () => {
  test("is refused with a long id cut", () => {
    const id = "n".repeat(100_000);
    const word = { id, text: "a", start: 0, end: 1 };
    for (const words of [[word, word], [{ ...word, end: -1 }]]) {
      assert.throws(
        () => parseWords(words),
        (e: Error) =>
          e.message.length < 200 && e.message.includes(`"${"n".repeat(24)}…${"n".repeat(15)}"`),
      );
    }
  });
});

/** What reasons over the misses sees them all, however few an answer lists. */
describe("past 100 misses", () => {
  test("reading time still names the cause of a late cue", () => {
    const n = 130;
    const slice = (from: number) => ({ slice: [from, from + 2] as [number, number], at: 0 });
    const f = film([beatRef("b1", 10, slice(0)), beatRef("b2", 10, slice(1))]);
    f.world.text = { k: { en: "hi" } };
    const spoken = Array.from({ length: n }, (_, i) => ({ id: `w${i}`, start: 5 + i }));
    const words = [...spoken, { id: "both", start: 1.5 }].map((w) => ({
      ...w,
      text: "a",
      end: w.start,
    }));
    const cues = Object.fromEntries(
      spoken.map((w, i) => [`c${i}`, { mark: `voice:${w.id}.start` }]),
    );
    const title = { mark: "voice:both.start" };
    const text = [
      { id: "k", on: { mark: "beat:b2.cue:title" }, off: { t: 5 } },
      { id: "k", on: title, off: { t: 5 } },
    ];
    const beats = { b1: beat("b1", { cues }), b2: { ...beat("b2", { cues: { title } }), text } };
    const { findings } = checkReadingTime({ dir: "/x", film: f, beats, words });
    assert.equal(findings.length, 6);
    for (const { message } of findings) {
      assert.match(message, /"voice:both\.start": the voice slices of "b1" and "b2" both play it/);
    }
  });

  const tmp = scratch("fv-limits-");
  after(tmp.cleanup);

  test("submit counts only what its answer leaves out", () => {
    const dir = join(tmp.dir, "film");
    mkdirSync(dir, { recursive: true });
    const beats = Array.from({ length: 150 }, (_, i) => beatRef(`b${i}`, 1));
    const sources = [{ id: "beat", kind: "recording" as const, tape: "t" }];
    const { timeline: _, ...f } = film(beats);
    writeFileSync(join(dir, "film.json"), JSON.stringify({ ...f, sources }));
    const misses = checkOutputs(dir, {
      id: "x",
      agent: "a",
      skill: "s",
      refs: [],
      expects: ["film.json"],
      allowedJobs: [],
    });
    assert.equal(misses.length, 1, JSON.stringify(misses.slice(0, 3)));
    assert.match(misses[0]?.message ?? "", /is reserved/);
  });
});
