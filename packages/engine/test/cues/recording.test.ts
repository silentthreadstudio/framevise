/** Recordings in the cue table: event marks, `take.json` and key sounds. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, test } from "node:test";
import { type Beat, type BeatRef, frameAtOrAfter, shownAt, sourceFrame } from "@framevise/spec";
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

  test("holds the frame before `from` until the segment starts, and its last frame after it", () => {
    assert.deepEqual(plates.slice(0, 9), [59, 59, 59, 59, 59, 59, 60, 60, 61]);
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

describe("an event at the edge of a piece", () => {
  const own = { ...beat("b1", {}), takeSounds: { key: { asset: "tick", gainDb: 0 } } };
  const T = take(150, [
    ["key-1", 60, "a"],
    ["key-2", 71, "b"],
  ]);
  const read = (segments: Segments, fps: 24 | 25 | 30 | 60 = 30) => {
    const film = screenFilm([playing(6, segments)], fps);
    const takes = { screen: T };
    const drawn = beatTakes(film, takes).get("b1")?.sources.screen?.frames ?? [];
    const sounds = takeSoundCues(film, { b1: own }, takes);
    return {
      seen: (frame: number) => drawn.findIndex((f) => f.plate >= frame),
      heard: (id: string) =>
        sounds.filter((c) => c.mark === `screen:${id}`).map((c) => Math.round(c.cue * fps)),
    };
  };

  test("on `from` is seen and heard when the piece starts, not while it waits", () => {
    const { seen, heard } = read([{ from: 2, to: 4, at: 1 }]);
    assert.equal(seen(60), 30);
    assert.deepEqual(heard("key-1"), [30]);
  });

  test("is heard where a cut is written after its second, once", () => {
    // Frame 71 is at 2.36666 s; events.json writes it 2.367.
    for (const fps of [24, 25, 30, 60] as const) {
      const { seen, heard } = read(
        [
          { from: 1.5, to: 2.367, at: 0 },
          { from: 2.367, to: 3, at: 0.867, rate: 0.5 },
        ],
        fps,
      );
      assert.deepEqual(heard("key-2"), [seen(71)], `${fps} fps`);
    }
  });

  test("that a fast piece jumps past is heard where the next one shows it", () => {
    const events = take(150, [["key-1", 59, "a"]]);
    const segments = [
      { from: 1, to: 2, at: 0, rate: 20 },
      { from: 2, to: 3, at: 0.05 },
    ];
    const film = screenFilm([playing(3, segments)]);
    const drawn = beatTakes(film, { screen: events }).get("b1")?.sources.screen?.frames ?? [];
    const sounds = takeSoundCues(film, { b1: own }, { screen: events });
    assert.deepEqual(
      sounds.map((c) => Math.round(c.cue * 30)),
      [drawn.findIndex((f) => f.plate >= 59)],
    );
  });

  test("seen and heard agree on 400 speed ramps at every frame rate", () => {
    let seed = 7;
    const rnd = () => {
      seed = (seed * 48271) % 2147483647;
      return seed / 2147483647;
    };
    const events = take(
      300,
      Array.from({ length: 60 }, (_, i): Logged => [`key-${i + 1}`, 5 * i + 3, "a"]),
    );
    for (const onFrame of [true, false]) {
      for (const fps of [24, 25, 30, 60] as const) {
        const wrong: string[] = [];
        for (let k = 0; k < 400; k++) {
          const q = (x: number) =>
            onFrame ? Number((Math.round(x * 30) / 30).toFixed(6)) : Number(x.toFixed(2));
          const a = q(1 + rnd() * 3);
          const b = q(a + 1 + rnd() * 2);
          let at = 0;
          const segments: Segments = [];
          for (const [from, to, rate] of [
            [0, a, 1],
            [a, b, [0.25, 0.5, 0.3, 0.75][k % 4] as number],
            [b, 10, 1],
          ] as const) {
            segments.push({ from, to, at, rate });
            at = Number((at + (to - from) / rate).toFixed(6));
          }
          const film = screenFilm([playing(Math.ceil(at) + 1, segments)], fps);
          const takes = { screen: events };
          const drawn = beatTakes(film, takes).get("b1")?.sources.screen?.frames ?? [];
          const cues = new Map<string, number[]>();
          for (const c of takeSoundCues(film, { b1: own }, takes)) {
            cues.set(c.mark, [...(cues.get(c.mark) ?? []), Math.round(c.cue * fps)]);
          }
          let n = 0;
          for (const e of events.events) {
            while ((drawn[n]?.plate ?? Number.POSITIVE_INFINITY) < e.frame) n++;
            const heard = cues.get(`screen:${e.id}`) ?? [];
            if (heard.length !== 1 || heard[0] !== n) {
              wrong.push(`${e.id} cut ${a}/${b}: seen ${n}, heard ${heard}`);
            }
          }
        }
        assert.deepEqual(wrong.slice(0, 3), [], `${fps} fps, ${wrong.length} wrong`);
      }
    }
  });
});

describe("what one film may ask of its takes", () => {
  const own = (id: string) => ({
    ...beat(id, {}),
    takeSounds: { key: { asset: "tick", gainDb: 0 } },
  });
  const crowd = (n: number) =>
    take(
      30,
      Array.from({ length: n }, (_, i): Logged => [`key-${i + 1}`, 3, "a"]),
    );

  test("is at most 5000 key sounds", () => {
    const film = screenFilm([playing(2, [{ from: 0, to: 1, at: 0 }])]);
    assert.throws(
      () => takeSoundCues(film, { b1: own("b1") }, { screen: crowd(5001) }),
      /beat "b1" source "screen": more than 5000 key sounds/,
    );
  });

  test("is counted over the film, not beat by beat: frames", () => {
    const beats = [0, 1, 2].map((i) => playing(800, [{ from: 0, to: 5, at: 0 }], `b${i}`));
    assert.throws(
      () => beatTakes(screenFilm(beats), { screen: TAKE }),
      /beat "b2" source "screen".*60000 frames/,
    );
  });

  test("is counted over the film, not beat by beat: events walked", () => {
    const beats = Array.from({ length: 12 }, (_, i) =>
      playing(2, [{ from: 0, to: 1, at: 0 }], `b${i}`),
    );
    assert.throws(
      () => beatTakes(screenFilm(beats), { screen: crowd(18000) }),
      /source "screen": the film plays more than \d+ events/,
    );
  });
});

describe("a take carried over a beat's cut", () => {
  const own = (id: string) => ({
    ...beat(id, {}),
    takeSounds: { key: { asset: "tick", gainDb: 0 } },
  });
  const T = take(150, [["key-1", 70, "a"]]);
  const sounded = (second: BeatRef, first = playing(1.4, [{ from: 1, to: 2.35, at: 0 }])) =>
    takeSoundCues(screenFilm([first, second]), { b1: own("b1"), b2: own("b2") }, { screen: T }).map(
      (c) => c.beat,
    );

  test("holds the last plate of the beat before until its own piece starts", () => {
    const refs = [
      playing(1.4, [{ from: 1, to: 2.35, at: 0 }]),
      playing(1, [{ from: 2.35, to: 3, at: 0.2 }], "b2"),
    ];
    const drawn = beatTakes(screenFilm(refs), { screen: T }).get("b2")?.sources.screen;
    assert.equal(drawn?.frames[0]?.plate, 70);
  });

  test("sounds a key once, though both beats show its frame", () => {
    // The cut at 2.35 s is inside frame 70: the first beat ends on it, the second starts on it.
    assert.deepEqual(sounded(playing(1, [{ from: 2.35, to: 3, at: 0 }], "b2")), ["b1"]);
  });

  test("does not sound it where the first beat showed it and has no key sound", () => {
    const refs = [
      playing(1.4, [{ from: 1, to: 2.35, at: 0 }]),
      playing(1, [{ from: 2.35, to: 3, at: 0 }], "b2"),
    ];
    const beats = { b1: beat("b1", {}), b2: own("b2") };
    assert.deepEqual(takeSoundCues(screenFilm(refs), beats, { screen: T }), []);
  });

  test("sounds it again when the second beat goes back to it", () => {
    const back = playing(2, [{ from: 2, to: 3, at: 0 }], "b2");
    assert.deepEqual(sounded(back), ["b1", "b2"]);
  });

  test("does not sound it again when the second beat only starts its piece later", () => {
    const later = playing(2, [{ from: 2.35, to: 3, at: 0.5 }], "b2");
    assert.deepEqual(sounded(later), ["b1"]);
  });
});

describe("a take cut at random into pieces and beats", () => {
  const sounds = { takeSounds: { key: { asset: "tick", gainDb: 0 } } };
  /** A key on every second frame of 20 s at 30 fps. */
  const EVERY = take(
    600,
    Array.from({ length: 299 }, (_, i): Logged => [`key-${i + 1}`, 2 * i + 2, "a"]),
  );
  const six = (x: number) => Number(x.toFixed(6));

  /** Beats whose pieces go forward through the take, with cuts, gaps, holds and rates. */
  function cut(rnd: () => number): { refs: BeatRef[]; covered: Set<number> } {
    const pick = <T>(list: readonly T[]) => list[Math.floor(rnd() * list.length)] as T;
    const covered = new Set<number>();
    const refs: BeatRef[] = [];
    let from = 1;
    for (let b = 0; b < 2 + Math.floor(rnd() * 4); b++) {
      const segments: Segments = [];
      let at = pick([0, 0, 0.02, six(rnd() * 0.2)]);
      for (let k = 0; k < 1 + Math.floor(rnd() * 3); k++) {
        from = six(from + pick([0, 0, 0.001, 1 / 30, six(rnd() * 0.3)]));
        const to = six(from + pick([0.005, 0.02, six(rnd() * 0.6), 0.5]) + 0.001);
        const rate = pick([1, 1, 0.5, 2, 4, 0.25]);
        segments.push({ from, to, at, rate });
        for (let f = Math.floor(from * 30 + 1e-6); f < Math.ceil(to * 30 - 1e-6); f++) {
          covered.add(f);
        }
        at = six(at + (to - from) / rate + pick([0, 0, six(rnd() * 0.1)]) + 0.000001);
        from = to;
      }
      refs.push(playing(six(at + pick([0, 0, 0.3])), segments, `b${b}`));
    }
    return { refs, covered };
  }

  /** What the film shows and sounds, and the film frame each pass's event is first on screen. */
  function heard(refs: BeatRef[], fps: 24 | 25 | 30 | 60) {
    const film = screenFilm(refs, fps);
    const beats = Object.fromEntries(refs.map((r) => [r.id, { ...beat(r.id, {}), ...sounds }]));
    const drawn = beatTakes(film, { screen: EVERY });
    const plates = refs.flatMap(
      (r) => drawn.get(r.id)?.sources.screen?.frames.map((f) => f.plate) ?? [],
    );
    const said = new Map<string, number[]>();
    for (const c of takeSoundCues(film, beats, { screen: EVERY })) {
      said.set(c.mark, [...(said.get(c.mark) ?? []), Math.round(c.cue * fps)]);
    }
    return { plates, said };
  }

  const seeded = (seed: number) => () => {
    seed = (seed * 48271) % 2147483647;
    return seed / 2147483647;
  };

  for (const fps of [24, 25, 30, 60] as const) {
    test(`sounds every key it covers once, where it comes on screen, at ${fps} fps`, () => {
      const rnd = seeded(20260 + fps);
      for (let trial = 0; trial < 500; trial++) {
        const { refs, covered } = cut(rnd);
        const { plates, said } = heard(refs, fps);
        const what = `trial ${trial}: ${JSON.stringify(refs.map((r) => [r.dur, r.plays]))}`;
        assert.ok(
          plates.every((p, n) => n === 0 || p >= (plates[n - 1] as number)),
          `the picture steps back, ${what}`,
        );
        for (const e of EVERY.events) {
          const on = covered.has(e.frame) ? plates.findIndex((p) => p >= e.frame) : -1;
          assert.deepEqual(
            said.get(`screen:${e.id}`) ?? [],
            on < 0 ? [] : [on],
            `${e.id} on take frame ${e.frame}, ${what}`,
          );
        }
      }
    });

    test(`sounds again what a later beat plays again, at ${fps} fps`, () => {
      const rnd = seeded(771 + fps);
      for (let trial = 0; trial < 200; trial++) {
        const { refs, covered } = cut(rnd);
        const again = refs.map((r) => ({ ...r, id: `${r.id}-again`, dir: `beats/${r.id}-again/` }));
        const once = heard(refs, fps).plates.length;
        const { plates, said } = heard([...refs, ...again], fps);
        const back = plates.findIndex((p, n) => n >= once && p < (plates[n - 1] as number));
        // Pieces so short that the replay lands on the frame left on screen show nothing again.
        if (back < 0 || (plates[back] as number) > 31) continue;
        const what = `trial ${trial}: ${JSON.stringify(refs.map((r) => [r.dur, r.plays]))}`;
        for (const e of EVERY.events) {
          if (!covered.has(e.frame)) continue;
          const first = plates.slice(0, back).findIndex((p) => p >= e.frame);
          const second = plates.findIndex((p, n) => n >= back && p >= e.frame);
          assert.deepEqual(
            said.get(`screen:${e.id}`) ?? [],
            [first, second].filter((n) => n >= 0),
            `${e.id} on take frame ${e.frame}, ${what}`,
          );
        }
      }
    });
  }
});

describe("the wait before a scene's first piece", () => {
  const sounds = { takeSounds: { key: { asset: "tick", gainDb: 0 } } };
  const T = take(300, [
    ["key-1", 30, "a"],
    ["key-2", 60, "b"],
    ["key-3", 270, "c"],
  ]);
  const of = (refs: BeatRef[], fps: 24 | 25 | 30 | 60 = 30) => {
    const film = screenFilm(refs, fps);
    const beats = Object.fromEntries(refs.map((r) => [r.id, { ...beat(r.id, {}), ...sounds }]));
    const drawn = beatTakes(film, { screen: T });
    const cues = takeSoundCues(film, beats, { screen: T });
    const start = (id: string) =>
      refs
        .slice(
          0,
          refs.findIndex((r) => r.id === id),
        )
        .reduce((s, r) => s + r.dur, 0);
    return {
      plates: (id: string) => drawn.get(id)?.sources.screen?.frames.map((f) => f.plate) ?? [],
      heard: (id: string) =>
        cues
          .filter((c) => c.beat === id)
          .map((c) => [c.mark.slice(7), Math.round((c.cue - start(id)) * fps)]),
    };
  };
  /** The end of the recording, a title, then the whole of it told from the start. */
  const coldOpen = [
    playing(2, [{ from: 8, to: 10, at: 0 }]),
    beatRef("title", 3),
    playing(4, [{ from: 0, to: 3, at: 0.8 }], "b2"),
  ];

  test("never shows a later part that an earlier scene showed: a cold open", () => {
    const { plates, heard } = of(coldOpen);
    assert.deepEqual(plates("b2").slice(0, 26), [...Array(25).fill(0), 1]);
    assert.deepEqual(heard("b2"), [
      ["key-1", 54],
      ["key-2", 84],
    ]);
  });

  for (const fps of [24, 25, 30, 60] as const) {
    test(`brings a replayed key on when it sounds, at ${fps} fps`, () => {
      const refs = [
        playing(4, [{ from: 0, to: 4, at: 0 }]),
        playing(3, [{ from: 2, to: 4, at: 1 }], "b2"),
      ];
      const { plates, heard } = of(refs, fps);
      assert.deepEqual(plates("b2").slice(0, fps), Array(fps).fill(59));
      assert.deepEqual(heard("b2"), [["key-2", fps]]);
      assert.equal(plates("b2")[fps], 60);
    });
  }

  test("holds the frame the scene before left, where the scene takes it up", () => {
    // b1 ends inside take frame 60, which has the key; b2 goes on from the key's second.
    const refs = [
      playing(1.0334, [{ from: 1, to: 2.0334, at: 0 }]),
      playing(5, [{ from: 2, to: 4, at: 1.5 }], "b2"),
    ];
    const { plates, heard } = of(refs);
    assert.deepEqual(plates("b2").slice(0, 46), Array(46).fill(60));
    assert.deepEqual(heard("b2"), []);
  });

  test("places a mark on a key that it shows at the scene's first frame", () => {
    const refs = [
      playing(1.0334, [{ from: 1, to: 2.0334, at: 0 }]),
      playing(5, [{ from: 2, to: 4, at: 1.5 }], "b2"),
    ];
    const { table, issues } = buildCues({
      film: screenFilm(refs),
      beats: { b1: beat("b1", {}), b2: beat("b2", { cues: { x: { mark: "screen:key-2" } } }) },
      takes: { screen: T },
    });
    assert.deepEqual(issues, []);
    assert.equal(table.cues[0]?.frames["16x9"], 31);
  });

  test("places marks at the first frame where the wait holds a frame past `from`", () => {
    // b1 leaves take frame 61; b2 starts from frame 60 and its first piece draws past 61.
    const keys = take(300, [
      ["key-2", 60, "b"],
      ["key-3", 61, "c"],
    ]);
    for (const [fps, rate] of [
      [24, 1],
      [25, 1.5],
      [30, 2],
      [60, 4],
    ] as const) {
      const refs = [
        playing(1.37, [{ from: 1, to: 2.05, at: 0 }]),
        playing(3, [{ from: 2, to: 4, at: 0.8, rate }], "b2"),
      ];
      const film = screenFilm(refs, fps);
      assert.equal(
        beatTakes(film, { screen: keys }).get("b2")?.sources.screen?.frames[0]?.plate,
        61,
      );
      const cues = { x: { mark: "screen:key-2" }, y: { mark: "screen:key-3" } };
      const { table, issues } = buildCues({
        film,
        beats: { b1: beat("b1", {}), b2: beat("b2", { cues }) },
        takes: { screen: keys },
      });
      assert.deepEqual(issues, []);
      const start = Math.round(1.37 * fps);
      assert.deepEqual(
        table.cues.map((c) => c.frames["16x9"]),
        [start, start],
        `${fps} fps at rate ${rate}`,
      );
    }
  });

  test("holds no frame past the take's last", () => {
    // The piece lies wholly in the 50 ms a piece may run past a 10 s take.
    const refs = [playing(2, [{ from: 10.04, to: 10.05, at: 1 }])];
    const made = beatTakes(screenFilm(refs), { screen: T }).get("b1")?.sources.screen?.frames ?? [];
    assert.equal(made[0]?.plate, 299);
    assert.ok(made.every((f) => f.plate <= 299 && f.mouse !== undefined));
  });

  test("does not sound again a key still on screen where the scene starts at once", () => {
    // b1 leaves take frame 60; b2 is written from just before it and draws it at once.
    const refs = [
      playing(1.0334, [{ from: 1, to: 2.0334, at: 0 }]),
      playing(2, [{ from: 1.999667, to: 3, at: 0 }], "b2"),
    ];
    const { plates, heard } = of(refs, 24);
    assert.equal(plates("b2")[0], 60);
    assert.deepEqual(heard("b2"), []);
  });

  test("does not step back for a wait where the piece takes up what is on screen", () => {
    // b2's `from` is just before take frame 60, which b1 left; its piece draws past it at once.
    const refs = [
      playing(1.0334, [{ from: 1, to: 2.0334, at: 0 }]),
      playing(2, [{ from: 1.999667, to: 3, at: 0.01 }], "b2"),
    ];
    const { plates, heard } = of(refs, 24);
    assert.deepEqual(plates("b2").slice(0, 2), [60, 61]);
    assert.deepEqual(heard("b2"), []);
  });

  test("shows the frame before the earliest piece of a start too short to be seen", () => {
    // The first piece is over between two film frames; the second goes back in the take.
    const refs = [
      playing(3, [
        { from: 5, to: 5.001, at: 0.501 },
        { from: 2, to: 3, at: 0.503 },
      ]),
    ];
    const seen = of(refs).plates("b1");
    assert.ok(
      seen.every((p, n) => n === 0 || p >= (seen[n - 1] as number)),
      `${seen.slice(0, 20)}`,
    );
  });
});

describe("a take told by scenes in any order", () => {
  const sounds = { takeSounds: { key: { asset: "tick", gainDb: 0 } } };
  /** A key on every second frame of 20 s at 30 fps, the first frame's too. */
  const EVERY = take(
    600,
    Array.from({ length: 300 }, (_, i): Logged => [`key-${i + 1}`, 2 * i, "a"]),
  );
  const six = (x: number) => Number(x.toFixed(6));

  interface Scene {
    ref: BeatRef;
    /** Film seconds into the scene that the first piece starts. */
    wait: number;
    /** The take frames `[lo, hi)` of each piece. */
    own: [number, number][];
  }

  /** Scenes that start anywhere in the take and go forward in it, among scenes with none of it. */
  function film(rnd: () => number): Scene[] {
    const pick = <T>(list: readonly T[]) => list[Math.floor(rnd() * list.length)] as T;
    const scenes: Scene[] = [];
    let left = 0;
    for (let b = 0; b < 2 + Math.floor(rnd() * 5); b++) {
      if (rnd() < 0.2) scenes.push({ ref: beatRef(`t${b}`, pick([0.5, 1.02])), wait: 0, own: [] });
      // Where the last one ended, just beside it, at the start or anywhere.
      let from = six(
        Math.max(0, pick([left, left, left + 1 / 30, left - 1 / 30, left - 1, 0, rnd() * 12])),
      );
      const segments: Segments = [];
      const own: [number, number][] = [];
      const wait = pick([0, 0, 0.02, 0.8, six(rnd())]);
      let at = wait;
      for (let k = 0; k < 1 + Math.floor(rnd() * 3); k++) {
        if (k > 0) from = six(from + pick([0, 0, 0.001, 1 / 30, rnd() * 0.3]));
        const to = six(from + pick([0.005, 0.02, rnd() * 0.6, 0.5]) + 0.001);
        const rate = pick([1, 1, 0.5, 2, 4, 0.25]);
        segments.push({ from, to, at, rate });
        own.push([sourceFrame(from, 30), frameAtOrAfter(to, 30)]);
        at = six(at + (to - from) / rate + pick([0, 0, rnd() * 0.1]) + 0.000001);
        from = to;
      }
      left = from;
      // Long enough after the last piece for its last frame to be drawn.
      scenes.push({ ref: playing(six(at + pick([0.2, 0.5])), segments, `b${b}`), wait, own });
    }
    return scenes;
  }

  for (const fps of [24, 25, 30, 60] as const) {
    test(`keeps each scene going forward and every key with its picture, at ${fps} fps`, () => {
      let seed = 4099 + fps;
      const rnd = () => {
        seed = (seed * 48271) % 2147483647;
        return seed / 2147483647;
      };
      for (let trial = 0; trial < 600; trial++) {
        const scenes = film(rnd);
        const refs = scenes.map((s) => s.ref);
        const made = screenFilm(refs, fps);
        const beats = Object.fromEntries(refs.map((r) => [r.id, { ...beat(r.id, {}), ...sounds }]));
        const drawn = beatTakes(made, { screen: EVERY });
        const said = new Map<string, number[]>();
        for (const c of takeSoundCues(made, beats, { screen: EVERY })) {
          const key = `${c.beat} ${c.mark}`;
          said.set(key, [...(said.get(key) ?? []), Math.round(c.cue * fps)]);
        }
        const what = () =>
          `trial ${trial}: ${JSON.stringify(refs.map((r) => [r.id, r.dur, r.plays]))}`;
        let start = 0;
        let film0 = 0;
        /** The take frame the recording was last left on. */
        let left = -1;
        for (const { ref, wait, own } of scenes) {
          start += ref.dur;
          const from = film0;
          film0 = Math.round(start * fps);
          const plates = drawn.get(ref.id)?.sources.screen?.frames.map((f) => f.plate);
          if (!plates) continue;
          assert.ok(
            plates.every((p, n) => n === 0 || p >= (plates[n - 1] as number)),
            `${ref.id} jumps back: ${plates}, ${what()}`,
          );
          const [lo] = own[0] as [number, number];
          const goesOn = left >= 0 && (left === lo || left === lo - 1);
          // Six take frames are the most a piece draws past its `from` on its first film frame.
          const beside = left >= lo - 1 && left <= lo + 6;
          if (wait >= 2 / fps && (goesOn || !beside)) {
            const held = goesOn ? left : Math.max(0, lo - 1);
            assert.equal(plates[0], held, `${ref.id} waits on the wrong frame, ${what()}`);
          }
          // A picture that went back at the cut shows again all it plays; else only what is new.
          const above = (plates[0] as number) < left ? -1 : left;
          for (const e of EVERY.events) {
            const covered = own.some(([a, b]) => e.frame >= a && e.frame < b);
            const n: number = plates.findIndex((p) => p >= e.frame);
            const expected: number[] = covered && e.frame > above && n >= 0 ? [from + n] : [];
            assert.deepEqual(
              said.get(`${ref.id} screen:${e.id}`) ?? [],
              expected,
              `${ref.id} ${e.id} on take frame ${e.frame}, ${what()}`,
            );
          }
          left = plates.at(-1) as number;
        }
      }
    });
  }
});

describe("a mark and its key sound in one scene that tells more than once", () => {
  const sounds = { takeSounds: { key: { asset: "tick", gainDb: 0 } } };
  const T = take(300, [
    ["key-1", 30, "a"],
    ["key-2", 60, "b"],
  ]);
  /** The last scene's frames where `key` is marked and where it is heard. */
  const both = (refs: BeatRef[], key: string) => {
    const film = screenFilm(refs);
    const last = refs.at(-1) as BeatRef;
    const start = Math.round(refs.slice(0, -1).reduce((s, r) => s + r.dur, 0) * 30);
    const beats = Object.fromEntries(
      refs.map((r) => {
        const cues = r === last ? { x: { mark: `screen:${key}` } } : {};
        return [r.id, { ...beat(r.id, { cues }), ...sounds }];
      }),
    );
    const { table } = buildCues({ film, beats, takes: { screen: T } });
    return {
      marked: table.cues.map((c) => (c.frames["16x9"] as number) - start),
      heard: takeSoundCues(film, beats, { screen: T })
        .filter((c) => c.beat === last.id && c.mark === `screen:${key}`)
        .map((c) => Math.round(c.cue * 30) - start),
    };
  };
  /** The end of the recording, then the whole of it from the start, `wait` seconds in. */
  const again = (wait: number) =>
    playing(7 + wait, [
      { from: 8, to: 10, at: wait },
      { from: 0, to: 3, at: 3 + wait },
    ]);

  for (const [name, refs] of [
    ["from the scene's start", [again(0)]],
    ["after a wait that holds a later frame", [again(0.5)]],
    ["after a title", [beatRef("t", 2), again(0.5)]],
  ] as const) {
    test(`lands on the later piece's telling, ${name}`, () => {
      for (const key of ["key-1", "key-2"]) {
        const { marked, heard } = both([...refs], key);
        assert.equal(heard.length, 1);
        assert.deepEqual(marked, heard, key);
      }
    });
  }

  /** Stops on the second key. */
  const toKey = playing(1.0334, [{ from: 1, to: 2.0334, at: 0 }], "b0");

  test("lands on the first frame after a piece too short to be seen", () => {
    const next = playing(4, [
      { from: 5, to: 5.001, at: 0.801 },
      { from: 2, to: 4, at: 0.803 },
    ]);
    assert.deepEqual(both([toKey, next], "key-2"), { marked: [0], heard: [] });
  });

  test("lands on the replay of a key, in a scene that goes on and then back", () => {
    const next = playing(6, [
      { from: 2.0334, to: 3, at: 0.8 },
      { from: 0.5, to: 1.5, at: 3 },
    ]);
    const { marked, heard } = both([toKey, next], "key-1");
    assert.deepEqual(marked, heard);
    assert.equal(heard.length, 1);
  });
});

describe("what a mark costs", () => {
  test("is one walk of the film, however many marks ask", () => {
    // 198,000 showings: just under the cap, which a second walk counted with the first would pass.
    const crowd = take(
      30,
      Array.from({ length: 18000 }, (_, i): Logged => [`key-${i + 1}`, 3, "a"]),
    );
    const refs = Array.from({ length: 11 }, (_, i) =>
      playing(2, [{ from: 0, to: 1, at: 0 }], `b${i}`),
    );
    const beats = Object.fromEntries(
      refs.map((r, i) => {
        const cues = Object.fromEntries(
          Array.from({ length: 1000 }, (_, k) => [`m${k}`, { mark: `screen:key-${i + k + 1}` }]),
        );
        return [r.id, beat(r.id, { cues })];
      }),
    );
    const film = screenFilm(refs);
    const { table, issues } = buildCues({ film, beats, takes: { screen: crowd } });
    assert.deepEqual(issues, []);
    assert.equal(table.cues.length, 11000);
  });
});

describe("a mark, its key sound and its key in take.json", () => {
  const sounds = { takeSounds: { key: { asset: "tick", gainDb: 0 } } };
  /** A key on every second frame of 20 s at 30 fps, each with a name of its own. */
  const EVERY = take(
    600,
    Array.from({ length: 300 }, (_, i): Logged => [`key-${i + 1}`, 2 * i, `k${i + 1}`]),
  );
  const six = (x: number) => Number(x.toFixed(6));

  interface Scene {
    ref: BeatRef;
    /** The take frames `[lo, hi)` of each piece. */
    own: [number, number][];
  }

  /**
   * The take frames on screen already as the scene goes on from them: of each drawn piece that
   * does not take the picture back, those it plays up to the frame it starts on, and no later than
   * the scene's first. A piece too short to be drawn counts with the next. `before` is the frame the
   * recording was last left on.
   */
  function onScreen(
    ref: BeatRef,
    plates: readonly number[],
    before: number,
    start: number,
    fps: number,
  ): [number, number][] {
    const segments = [...(ref.plays?.[0]?.segments ?? [])].sort((a, b) => a.at - b.at);
    const from = Math.round(start * fps);
    const begins = segments.map((g) => {
      let n = 0;
      while (n < plates.length && shownAt([g], (from + n) / fps - start)?.held === "start") n++;
      return n;
    });
    const out: [number, number][] = [];
    let short: [number, number][] = [];
    for (const [k, g] of segments.entries()) {
      short.push([sourceFrame(g.from, 30), frameAtOrAfter(g.to, 30)]);
      const n = begins[k] as number;
      if (n >= (begins[k + 1] ?? plates.length)) continue;
      const first = plates[n] as number;
      if (first >= (n === 0 ? before : (plates[n - 1] as number))) {
        const upTo = Math.min(first, plates[0] as number) + 1;
        out.push(...short.map(([a, b]): [number, number] => [a, Math.min(b, upTo)]));
      }
      short = [];
    }
    return out;
  }

  /** Scenes and titles, whose pieces go on and back within a scene and from one to the next. */
  function film(rnd: () => number): Scene[] {
    const pick = <T>(list: readonly T[]) => list[Math.floor(rnd() * list.length)] as T;
    const scenes: Scene[] = [];
    let left = 1;
    for (let b = 0; b < 2 + Math.floor(rnd() * 4); b++) {
      if (rnd() < 0.2) scenes.push({ ref: beatRef(`t${b}`, pick([0.5, 1.02])), own: [] });
      const back = pick([0, 1, 2, 3, 5, 30]) / 30;
      let from = six(Math.max(0, pick([left - back, left - back, left, 0, rnd() * 8])));
      const segments: Segments = [];
      const own: [number, number][] = [];
      let at = pick([0, 0, 0.02, 0.8, six(rnd())]);
      for (let k = 0; k < 1 + Math.floor(rnd() * 4); k++) {
        if (k > 0) {
          const step = pick([0, 0, 1 / 30, rnd() * 0.2, -0.1, -0.6, -from]);
          from = six(Math.max(0, from + step));
        }
        const to = six(from + pick([0.005, 0.05, rnd() * 0.6, 0.5, 1]) + 0.001);
        const rate = pick([1, 1, 1.37, 2, 4, 0.5, 0.25]);
        segments.push({ from, to, at, rate });
        own.push([sourceFrame(from, 30), frameAtOrAfter(to, 30)]);
        at = six(at + (to - from) / rate + pick([0, 0, rnd() * 0.1]) + 0.000001);
        from = to;
      }
      left = from;
      scenes.push({ ref: playing(six(at + pick([0.2, 0.5])), segments, `b${b}`), own });
    }
    return scenes;
  }

  for (const fps of [24, 25, 30, 60] as const) {
    test(`agree, or the mark is the first frame of a scene that already shows it, ${fps} fps`, () => {
      let seed = 911 + fps;
      const rnd = () => {
        seed = (seed * 48271) % 2147483647;
        return seed / 2147483647;
      };
      for (let trial = 0; trial < 300; trial++) {
        const scenes = film(rnd);
        const refs = scenes.map((s) => s.ref);
        const made = screenFilm(refs, fps);
        /** The events around what each scene plays, played by it or not. */
        const asked = scenes.map(({ own }) => {
          const lo = Math.min(...own.map(([a]) => a)) - 6;
          const hi = Math.max(...own.map(([, b]) => b)) + 6;
          return EVERY.events.filter((e) => e.frame >= lo && e.frame < hi);
        });
        const beats = Object.fromEntries(
          refs.map((r, i) => {
            const cues = Object.fromEntries(
              (asked[i] ?? []).map((e) => [e.id, { mark: `screen:${e.id}` }]),
            );
            return [r.id, { ...beat(r.id, { cues }), ...sounds }];
          }),
        );
        const takes = { screen: EVERY };
        const drawn = beatTakes(made, takes);
        const heard = new Map<string, number[]>();
        for (const c of takeSoundCues(made, beats, takes)) {
          const key = `${c.beat} ${c.mark}`;
          heard.set(key, [...(heard.get(key) ?? []), Math.round(c.cue * fps)]);
        }
        const { table } = buildCues({ film: made, beats, takes });
        const marked = new Map(table.cues.map((c) => [`${c.beat} ${c.name}`, c.frames["16x9"]]));
        const what = () => `trial ${trial}: ${JSON.stringify(refs.map((r) => [r.dur, r.plays]))}`;
        let start = 0;
        /** The take frame the recording was last left on. */
        let left = -1;
        for (const [i, ref] of refs.entries()) {
          const from = Math.round(start * fps);
          const at = start;
          start += ref.dur;
          const frames = drawn.get(ref.id)?.sources.screen?.frames ?? [];
          const plates = frames.map((f) => f.plate);
          const kept = onScreen(ref, plates, left, at, fps);
          left = plates.at(-1) ?? left;
          for (const e of asked[i] ?? []) {
            const where = () => `${ref.id} ${e.id} on take frame ${e.frame}, ${what()}`;
            const sounded = heard.get(`${ref.id} screen:${e.id}`) ?? [];
            const named: number[] = [];
            for (let n = 0; n < frames.length; n++) {
              if (frames[n]?.keys.includes(e.key as string)) named.push(from + n);
            }
            assert.deepEqual(sounded, named, where());
            const there = kept.some(([a, b]) => e.frame >= a && e.frame < b);
            const once = sounded.length === 1 ? sounded[0] : undefined;
            const carried = sounded.length === 0 && there ? from : undefined;
            assert.equal(marked.get(`${ref.id} ${e.id}`), once ?? carried, where());
          }
        }
      }
    });
  }
});
