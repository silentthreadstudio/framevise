/** What a beat plays of the film's sources: the new list and the old voice slice read as one. */
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { Ajv2020 } from "ajv/dist/2020.js";
import { beatPlays, type FilmInput, jsonSchemas, validateFilm } from "../../src/index.ts";
import { loadFixture } from "../load-fixture.ts";

describe("what a beat plays", () => {
  const slice = { slice: [1, 3] as [number, number], at: 0.5 };
  const screen = { source: "screen", segments: [{ from: 0, to: 2, at: 0, rate: 2 }] };
  const voice = { source: "voice", segments: [{ from: 1, to: 3, at: 0.5 }] };

  test("an old voice slice reads as one entry of the source voice", () => {
    assert.deepEqual(beatPlays({ voice: slice }), [voice]);
  });

  test("the slice comes before the entries listed, and neither is needed", () => {
    assert.deepEqual(beatPlays({ voice: slice, plays: [screen] }), [voice, screen]);
    assert.deepEqual(beatPlays({ plays: [screen] }), [screen]);
    assert.deepEqual(beatPlays({}), []);
  });
});

const VOICE = {
  id: "voice",
  kind: "voice",
  take: "take-1",
  words: "timeline/words.json",
  aligner: { model: "forced-aligner", stepMs: 80 },
};
const SCREEN = { id: "screen", kind: "recording", tape: "capture/tape.json", take: "screen-take" };

type Fields = Record<string, unknown>;

/** The valid beat fixture with these sources, its first beat changed, and its own beat.json. */
function playing(ref: Fields, sources: object[] = [VOICE, SCREEN], own: Fields = {}): FilmInput {
  const input = loadFixture("valid/beat-film");
  const { timeline: _, ...film } = input.film as { timeline: object; beats: Fields[] };
  const [first, ...rest] = film.beats;
  const { voice: __, ...entry } = first as Fields;
  const beats = [{ ...entry, ...ref }, ...rest];
  const id = String(entry.id);
  const beat = { ...(input.beats?.[id] as object), ...own };
  return {
    ...input,
    film: { ...film, sources, beats },
    beats: { ...input.beats, [id]: beat },
  };
}

const segments = [{ from: 1, to: 3, at: 0, rate: 0.5 }];
const screen = { source: "screen", segments };
const spoken = { source: "voice", segments: [{ from: 0, to: 1, at: 0 }] };

/** The issues of the plays alone: a fixture beat without its slice may leave words unplaced. */
const refusals = (input: FilmInput, lengths?: Record<string, number>) =>
  validateFilm(input, lengths).filter((i) => i.rule === "plays" && i.path.startsWith("/beats/0"));

const compiled = new Ajv2020({ strict: true, allErrors: true, validateFormats: false });
const schemas = jsonSchemas();
const filmSchema = compiled.compile(schemas["film.v0.json"]);
const beatSchema = compiled.compile(schemas["beat.v0.json"]);

describe("a beat's plays", () => {
  test("a voice and a recording together pass, in Zod and in JSON Schema", () => {
    const takeSounds = { key: { asset: "tick", gainDb: -12 } };
    const input = playing({ plays: [screen, spoken] }, undefined, { takeSounds });
    assert.deepEqual(validateFilm(input), []);
    assert.ok(filmSchema(input.film), JSON.stringify(filmSchema.errors));
    for (const beat of Object.values(input.beats ?? {})) assert.ok(beatSchema(beat));
  });

  const refused = (
    input: FilmInput,
    path: string,
    said: RegExp,
    lengths?: Record<string, number>,
  ) => {
    const [first, ...more] = refusals(input, lengths);
    assert.equal(first?.path, `/beats/0${path}`);
    assert.match(first?.message ?? "", /beat "/);
    assert.match(first?.message ?? "", said);
    assert.deepEqual(more, []);
  };
  const one = (segments: object[], source = "screen") => playing({ plays: [{ source, segments }] });

  test("refuses a source the film does not list", () => {
    refused(one(segments, "tv"), "/plays/0", /source "tv": the film lists no such source/);
  });

  test("refuses a source listed twice", () => {
    refused(playing({ plays: [screen, screen] }), "/plays/1", /source "screen": is listed twice/);
  });

  test("refuses a voice slice and a plays entry for the voice", () => {
    const voice = { slice: [0, 1], at: 0 };
    refused(playing({ voice, plays: [spoken] }), "/plays/0", /"voice": has a "voice" slice and/);
  });

  test("refuses a voice slice when no voice has the id voice, pointing at plays", () => {
    const input = playing({ voice: { slice: [0, 1], at: 0 } }, [{ ...VOICE, id: "host" }]);
    refused(input, "/voice", /the voice with the id voice.*"plays"/);
  });

  test("refuses a recording with no take, saying to record it", () => {
    const { take: _, ...bare } = SCREEN;
    refused(
      playing({ plays: [screen] }, [VOICE, bare]),
      "/plays/0",
      /"screen": has no take.*record/,
    );
  });

  test("refuses a voice at any rate but 1", () => {
    const slow = [{ from: 0, to: 1, at: 0, rate: 0.5 }];
    refused(one(slow, "voice"), "/plays/0/segments/0", /"voice".*rate 1 only/);
    assert.deepEqual(refusals(one([{ from: 0, to: 1, at: 0, rate: 1 }], "voice")), []);
  });

  test("refuses a segment that does not end after it starts", () => {
    refused(one([{ from: 2, to: 2, at: 0 }]), "/plays/0/segments/0", /"screen".*later "to"/);
  });

  test("refuses segments placed over one another, and takes ones that touch", () => {
    // The first runs at half speed, so it holds the beat until 4 s.
    const over = [...segments, { from: 3, to: 4, at: 3.9 }];
    refused(one(over), "/plays/0/segments/1", /segment 1 starts at 3.9 s, before segment 0 ends/);
    assert.deepEqual(refusals(one([...segments, { from: 3, to: 4, at: 4 }])), []);
    // The same seconds of the take twice is a replay, not an overlap.
    assert.deepEqual(refusals(one([...segments, { from: 1, to: 3, at: 4 }])), []);
  });

  test("refuses a segment past the take's end, when the take's length is known", () => {
    const input = one([{ from: 1, to: 3, at: 0 }]);
    const said = /to 3 s, past the end of its take at 2.5 s: lower "to"/;
    refused(input, "/plays/0/segments/0", said, { screen: 2.5 });
    assert.deepEqual(refusals(input, { screen: 3 }), []);
  });

  test("bounds how many it takes, and has no field for a camera", () => {
    const shape = (input: FilmInput) => validateFilm(input).map((i) => i.rule);
    for (const plays of [
      [],
      Array(21).fill(screen),
      [{ source: "screen", segments: [] }],
      [{ source: "screen", segments: Array(101).fill(segments[0]) }],
      [{ ...screen, camera: {} }],
      [{ source: "screen", segments: [{ ...segments[0], zoom: 2 }] }],
    ]) {
      const input = playing({ plays });
      assert.deepEqual(shape(input), ["shape"]);
      assert.ok(!filmSchema(input.film));
    }
    const loud = playing({}, undefined, { takeSounds: { key: { asset: "a", gainDb: 1e9 } } });
    assert.deepEqual(shape(loud), ["shape"]);
  });
});

describe("a piece that could not be heard or seen", () => {
  const said = (input: FilmInput, lengths: Record<string, number> = {}) =>
    validateFilm(input, lengths).map((i) => i.message);
  const id = String((loadFixture("valid/beat-film").film as { beats: Fields[] }).beats[0]?.id);
  const dur = Number((loadFixture("valid/beat-film").film as { beats: Fields[] }).beats[0]?.dur);
  const piece = (source: string, ...segments: Fields[]) => ({ plays: [{ source, segments }] });

  test("a voice piece past its take's end is refused by name, listed or a slice", () => {
    const listed = piece("voice", { from: 1, to: 25, at: 0 });
    assert.deepEqual(said(playing(listed), { voice: 20 }), [
      `beat "${id}" source "voice": segment 0 reads to 25 s, past the end of its take at 20 s: lower "to"`,
    ]);
    const slice = { voice: { slice: [1, 25], at: 0 } };
    assert.deepEqual(said(playing(slice), { voice: 20 }), [
      `beat "${id}" source "voice": its "voice" slice reads to 25 s, past the end of its take at 20 s: lower the slice's end`,
    ]);
  });

  test("up to 50 ms past a take's end is rounding, and more is refused", () => {
    for (const source of ["voice", "screen"]) {
      const near = piece(source, { from: 0, to: 20.05, at: 0 });
      assert.deepEqual(said(playing(near), { [source]: 20 }), []);
      const far = piece(source, { from: 0, to: 20.051, at: 0 });
      assert.match(said(playing(far), { [source]: 20 })[0] ?? "", /past the end of its take/);
    }
    const slice = { voice: { slice: [1, 20.05], at: 0 } };
    assert.deepEqual(said(playing(slice), { voice: 20 }), []);
  });

  test("half a millisecond into the piece before is let through", () => {
    const touching = piece(
      "screen",
      { from: 0, to: 1, at: 0, rate: 0.3 },
      { from: 1, to: 2, at: 3.333 },
    );
    assert.deepEqual(said(playing(touching)), []);
    const over = piece("screen", { from: 0, to: 1, at: 0, rate: 0.3 }, { from: 1, to: 2, at: 3.3 });
    assert.match(
      said(playing(over))[0] ?? "",
      /starts at 3\.3 s, before segment 0 ends at 3\.333333 s/,
    );
  });

  test("a piece that starts at or after its beat's end is refused by name", () => {
    for (const at of [dur, dur + 3]) {
      assert.deepEqual(said(playing(piece("screen", { from: 0, to: 1, at }))), [
        `beat "${id}" source "screen": segment 0 starts at ${at} s, at or after the beat's end at ${dur} s: lower its "at" or lengthen the beat`,
      ]);
    }
    assert.match(
      said(playing({ voice: { slice: [0, 1], at: dur } }))[0] ?? "",
      /"voice" slice starts at/,
    );
  });
});
