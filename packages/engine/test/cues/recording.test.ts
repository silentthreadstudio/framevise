/** Recordings in the cue table: event marks, `take.json` and key sounds. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, test } from "node:test";
import type { Beat, BeatRef } from "@framevise/spec";
import { beatTakes, buildCues, parseTake, takeSoundCues, type Word } from "../../src/cues/index.ts";
import { beat, beatRef } from "./film.ts";
import { type Logged, screenFilm, take, takeFiles } from "./take.ts";

type Segments = NonNullable<BeatRef["plays"]>[number]["segments"];

const playing = (dur: number, segments: Segments, id = "b1"): BeatRef => ({
  ...beatRef(id, dur),
  plays: [{ source: "screen", segments }],
});

/** Key 2 on frame 60 (2 s), a save on frame 75, a request open past the last frame. */
const TAKE = take(150, [
  ["key-1", 40, "a"],
  ["key-2", 60, "b"],
  ["save-1", 75],
  ["request-1", 150],
]);

const marked = (ref: BeatRef, mark: string, fps: 24 | 25 | 30 | 60 = 30) =>
  buildCues({
    film: screenFilm([ref], fps),
    beats: { [ref.id]: beat(ref.id, { cues: { hit: { mark } } }) },
    takes: { screen: TAKE },
  });

const why = (ref: BeatRef, mark: string) =>
  marked(ref, mark).issues.map((i) => [i.rule, i.message]);

describe("an event's mark", () => {
  const quarter = playing(12, [{ from: 1, to: 3, at: 3, rate: 0.25 }]);

  test("at 2.0 s of a segment from 1.0 s, placed at 3.0 s at quarter speed, is 7.0 s", () => {
    const { table, issues } = marked(quarter, "screen:key-2");
    assert.deepEqual(issues, []);
    assert.equal(table.cues[0]?.t, 7);
    assert.equal(table.cues[0]?.frames["16x9"], 210);
  });

  test("is the first film frame that shows it, at every frame rate", () => {
    // Placed at 0.01 s, between frames; the take's frame 40 then comes 1/3 s later.
    const ref = playing(4, [{ from: 1, to: 3, at: 0.01 }]);
    for (const fps of [24, 25, 30, 60] as const) {
      const t = marked(ref, "screen:key-1", fps).table.cues[0]?.t;
      assert.equal(t, Math.ceil((0.01 + 40 / 30 - 1) * fps) / fps, `${fps} fps`);
    }
  });

  test("resolves inside the beat that names it, by that beat's own segments", () => {
    const refs = [
      playing(3, [{ from: 1, to: 3, at: 0 }]),
      playing(3, [{ from: 2, to: 3, at: 1 }], "b2"),
    ];
    const cues = { hit: { mark: "screen:key-2", offset: 0.5 } };
    const { table, issues } = buildCues({
      film: screenFilm(refs),
      beats: { b1: beat("b1", { cues }), b2: beat("b2", { cues }) },
      takes: { screen: TAKE },
    });
    assert.deepEqual(issues, []);
    assert.deepEqual(
      table.cues.map((c) => c.t),
      [1.5, 4.5],
    );
    assert.deepEqual(table.marks, {});
  });

  const refused = (ref: BeatRef, mark: string, rule: string, said: RegExp) => {
    const [first] = why(ref, mark);
    assert.equal(first?.[0], rule);
    assert.match(first?.[1] ?? "", said);
  };

  test("played by no segment is an error naming the event, the beat and the source", () => {
    const short = playing(3, [{ from: 0, to: 2, at: 0 }]);
    refused(
      short,
      "screen:key-2",
      "unplaced-event",
      /"screen:key-2".*"screen" shows it in beat "b1"/,
    );
  });

  test("played twice in one beat is an error naming it", () => {
    const twice = playing(8, [
      { from: 1, to: 3, at: 0 },
      { from: 1, to: 3, at: 4, rate: 0.5 },
    ]);
    refused(twice, "screen:key-2", "unplaced-event", /"screen:key-2".*2 times in beat "b1"/);
  });

  test("past the beat's end, or overtaken by the next segment, is not shown", () => {
    refused(
      playing(0.5, [{ from: 1, to: 3, at: 0 }]),
      "screen:key-2",
      "unplaced-event",
      /no segment/,
    );
    const overtaken = playing(8, [
      { from: 1.9, to: 2.1, at: 0, rate: 20 },
      { from: 0, to: 1, at: 0.01 },
    ]);
    refused(overtaken, "screen:key-2", "unplaced-event", /no segment/);
  });

  test("never shown by the take, or unknown to it, is refused", () => {
    const all = playing(9, [{ from: 0, to: 5, at: 0 }]);
    refused(all, "screen:request-1", "unplaced-event", /no segment/);
    refused(all, "screen:key-9", "unknown-mark", /take of source "screen" has no event "key-9"/);
  });
});

describe("take.json", () => {
  const ref = playing(1, [{ from: 2, to: 2.2, at: 0.2, rate: 0.5 }]);
  const drawn = beatTakes(screenFilm([ref]), { screen: TAKE }).get("b1")?.sources.screen;
  const plates = drawn?.frames.map((f) => f.plate) ?? [];

  test("holds one entry for each film frame of the beat", () => {
    assert.equal(plates.length, 30);
    assert.equal(drawn?.scale, 2);
  });

  test("holds the first instant before the segment and its last frame after it", () => {
    assert.deepEqual(plates.slice(0, 9), [60, 60, 60, 60, 60, 60, 60, 60, 61]);
    // The segment ends on film second 0.6; its last frame, 65, holds to the beat's end.
    assert.deepEqual(plates.slice(16, 20), [65, 65, 65, 65]);
    assert.equal(plates.at(-1), 65);
  });

  test("gives the plate's mouse and caret, and each key on the frame that first shows it", () => {
    assert.deepEqual(drawn?.frames[8], {
      plate: 61,
      mouse: [61, 10],
      down: false,
      cursor: "text",
      focus: "editor",
      caret: { x: 61, y: 20, h: 30 },
      keys: [],
    });
    assert.deepEqual(
      drawn?.frames.flatMap((f, n) => (f.keys.length > 0 ? [[n, ...f.keys]] : [])),
      [[6, "b"]],
    );
  });

  test("is not made for a beat that plays no recording", () => {
    assert.equal(beatTakes(screenFilm([beatRef("b1", 1)]), { screen: TAKE }).size, 0);
  });

  test("is refused for a beat too long to draw frame by frame", () => {
    const long = playing(1e7, [{ from: 0, to: 1, at: 0 }]);
    assert.throws(() => beatTakes(screenFilm([long]), { screen: TAKE }), /beat "b1".*shorten it/);
  });
});

describe("key sounds", () => {
  const sounds = { key: { asset: "tick", gainDb: -12 }, save: { asset: "knock", gainDb: -9 } };
  const own: Beat = { ...beat("b1", {}), takeSounds: sounds };
  /** Once at speed, then the second key again at quarter speed. */
  const ref = playing(10, [
    { from: 1, to: 3, at: 0 },
    { from: 2, to: 2.6, at: 4, rate: 0.25 },
  ]);

  test("sound every showing of every event that has one, a slowed replay included", () => {
    const cues = takeSoundCues(screenFilm([ref]), { b1: own }, { screen: TAKE });
    assert.deepEqual(
      cues.map((c) => [c.mark, c.asset, Math.round(c.cue * 30)]),
      [
        ["screen:key-1", "tick", 10],
        ["screen:key-2", "tick", 30],
        ["screen:save-1", "knock", 45],
        ["screen:key-2", "tick", 120],
        ["screen:save-1", "knock", 180],
      ],
    );
    const drawn = beatTakes(screenFilm([ref]), { screen: TAKE }).get("b1")?.sources.screen?.frames;
    for (const c of cues) {
      const n = Math.round(c.cue * 30);
      const logged = TAKE.events.find((e) => `screen:${e.id}` === c.mark)?.frame ?? 0;
      assert.ok((drawn?.[n]?.plate ?? -1) >= logged, `${c.mark} shows on frame ${n}`);
      // The frame before is earlier in the take, or later: the replay jumps back.
      const before = drawn?.[n - 1]?.plate ?? -1;
      const here = drawn?.[n]?.plate ?? -1;
      assert.ok(before < logged || before > here, `${c.mark} is not new on frame ${n}`);
    }
  });

  test("are none without takeSounds", () => {
    const plain = beat("b1", {});
    assert.deepEqual(takeSoundCues(screenFilm([ref]), { b1: plain }, { screen: TAKE }), []);
  });
});

describe("two voices", () => {
  const word = (id: string, start: number, source?: string): Word => ({
    id,
    text: id,
    start,
    end: start + 0.2,
    ...(source ? { source } : {}),
  });
  const two = screenFilm([
    {
      ...beatRef("b1", 4, { slice: [0, 1], at: 0 }),
      plays: [{ source: "host", segments: [{ from: 0, to: 1, at: 2 }] }],
    },
  ]);
  two.sources?.push({ ...(two.sources[0] as object), id: "host" } as never);

  test("each places its own words, and each mark starts with its source's id", () => {
    const { table, issues } = buildCues({
      film: two,
      beats: {
        b1: beat("b1", {
          cues: { a: { mark: "voice:w0.start" }, b: { mark: "host:w0.start" } },
        }),
      },
      words: [word("w0", 0.1), word("w0", 0.5, "host"), word("w9", 3, "host")],
    });
    assert.deepEqual(issues, []);
    assert.equal(table.marks["voice:w0.start"]?.t, 0.1);
    assert.equal(table.marks["host:w0.start"]?.t, 2.5);
    assert.equal(table.marks["host:w9.start"], undefined);
  });

  test("a word of the second voice no beat plays says which source to add it to", () => {
    const { issues } = buildCues({
      film: two,
      beats: { b1: beat("b1", { cues: { a: { mark: "host:w9.start" } } }) },
      words: [word("w9", 3, "host")],
    });
    assert.match(issues[0]?.message ?? "", /"plays" of source "host"/);
  });
});

describe("a take read from its files", () => {
  const files = takeFiles(10, [["key-1", 2, "a"]]);
  const bad = (part: object) => () => parseTake({ ...files, ...part });

  test("is refused, naming the file, when it is not one", () => {
    assert.throws(bad({ "meta.json": { fps: 0, scale: 2 } }), /meta\.json: fps/);
    assert.throws(bad({ "meta.json": { fps: 30, scale: 1e9 } }), /meta\.json: scale/);
    assert.throws(bad({ "frames.json": [] }), /frames\.json holds no frame/);
    assert.throws(bad({ "frames.json": {} }), /frames\.json must hold an array/);
    assert.throws(bad({ "frames.json": [{ f: 1 }] }), /frames\.json: entry 0/);
    assert.throws(bad({ "frames.json": Array(60_001).fill(0) }), /more than 60000/);
    assert.throws(bad({ "events.json": Array(20_001).fill(0) }), /more than 20000/);
  });

  test("holds no event twice, of an unknown kind or off the take", () => {
    const events = (...e: object[]) => bad({ "events.json": e });
    const key = { id: "key-1", kind: "key", frame: 1 };
    assert.throws(events(key, key), /events\.json: entry 1/);
    assert.throws(events({ ...key, id: "key 1" }), /events\.json: entry 0/);
    assert.throws(events({ ...key, kind: "zap" }), /"key-1" has a kind/);
    assert.throws(events({ ...key, frame: 11 }), /"key-1" needs a frame from 0 to 10/);
    assert.throws(events({ ...key, frame: Number.NaN }), /needs a frame/);
  });
});

/** A take as the debounce tape would log it: an event for each key, click and save it lists. */
function debounce() {
  const tape = JSON.parse(
    readFileSync(
      join(import.meta.dirname, "../../../../workers/capture/test/fixtures/debounce/tape.json"),
      "utf8",
    ),
  ) as { fps: number; steps: { do: string; text?: string; key?: string }[] };
  const events: Logged[] = [];
  const counts = new Map<string, number>();
  let frame = 0;
  const log = (kind: string, key?: string) => {
    const n = (counts.get(kind) ?? 0) + 1;
    counts.set(kind, n);
    const id = `${kind}-${n}`;
    events.push(key === undefined ? [id, frame] : [id, frame, key]);
  };
  for (const step of tape.steps) {
    for (const key of step.text ?? (step.key ? [step.key] : [])) {
      log("key", key);
      if (step.key === "ControlOrMeta+s") log("save");
      frame += 3;
    }
    if (step.do === "click") log("click");
    frame += 2;
  }
  return { events, frames: frame + 30, fps: tape.fps };
}

describe("the debounce tape's key sounds", () => {
  const made = debounce();
  const screen = take(made.frames, made.events, made.fps);
  const seconds = made.frames / made.fps;
  const sound = { asset: "tick", gainDb: -12 };
  const own = { ...beat("b1", {}), takeSounds: { key: sound, click: sound, save: sound } };

  for (const fps of [24, 25, 30, 60] as const) {
    test(`each lands one frame after its picture at ${fps} fps, the slowed replay too`, () => {
      // Off a film frame, then the typing of the function again at quarter speed.
      const ref = playing(Math.ceil(seconds) + 14, [
        { from: 0, to: seconds, at: 0.013 },
        { from: 3, to: 6, at: seconds + 1, rate: 0.25 },
      ]);
      const made = screenFilm([ref], fps);
      const cues = takeSoundCues(made, { b1: own }, { screen });
      const drawn = beatTakes(made, { screen }).get("b1")?.sources.screen?.frames ?? [];
      const replayed = screen.events.filter((e) => e.frame / 30 >= 3 && e.frame / 30 < 6);
      assert.ok(replayed.length > 10);
      assert.equal(cues.length, screen.events.length + replayed.length);
      for (const c of cues) {
        const n = Math.round(c.cue * fps);
        const logged = screen.events.find((e) => `screen:${e.id}` === c.mark)?.frame ?? -1;
        const before = drawn[n - 1]?.plate ?? -1;
        const here = drawn[n]?.plate ?? -1;
        assert.ok(here >= logged, `${c.mark} shows on frame ${n}`);
        assert.ok(before < logged || before > here, `${c.mark} is not new on frame ${n}`);
      }
    });
  }
});
