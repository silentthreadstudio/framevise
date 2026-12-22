/** A film's sources: the list, the old `timeline` form read as one, and the marks each id starts. */
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { Ajv2020 } from "ajv/dist/2020.js";
import {
  Beat,
  Film,
  type FilmInput,
  filmSources,
  jsonSchemas,
  validateFilm,
  voiceSource,
} from "../../src/index.ts";
import { loadFixture } from "../load-fixture.ts";

const VOICE = {
  id: "voice",
  kind: "voice",
  take: "take-1",
  words: "timeline/words.json",
  aligner: { model: "forced-aligner", stepMs: 80 },
};
const recording = (id: string) => ({ id, kind: "recording", tape: `tapes/${id}.json` });

/** The valid beat fixture with `sources` in place of its `timeline`. */
function listing(sources: object[]): FilmInput {
  const input = loadFixture("valid/beat-film");
  const { timeline: _, ...film } = input.film as { timeline: object };
  return { ...input, film: { ...film, sources } };
}

const found = (input: FilmInput) => validateFilm(input).map((i) => [i.rule, i.path]);

describe("a film's sources", () => {
  test("an old voice driver reads as one source named voice", () => {
    const film = Film.parse(loadFixture("valid/beat-film").film);
    assert.deepEqual(filmSources(film), [VOICE]);
    assert.deepEqual(voiceSource(film), VOICE);
  });

  test("the list validates, in Zod and in the emitted JSON Schema", () => {
    const schema = new Ajv2020({ strict: true, allErrors: true, validateFormats: false }).compile(
      jsonSchemas()["film.v0.json"],
    );
    const input = listing([VOICE, recording("search-box")]);
    assert.deepEqual(validateFilm(input), []);
    assert.ok(schema(input.film));
    assert.deepEqual(voiceSource(Film.parse(input.film)), VOICE);
  });

  test("a film with no timeline and no sources is valid and has none", () => {
    const { timeline: _, ...film } = loadFixture("valid/windowed-film").film as {
      timeline?: object;
    };
    assert.deepEqual(validateFilm({ film }), []);
    assert.deepEqual(filmSources(Film.parse(film)), []);
  });

  test("refuses both forms at once", () => {
    const input = loadFixture("valid/beat-film");
    const film = { ...(input.film as object), sources: [recording("demo")] };
    assert.deepEqual(found({ ...input, film }), [["source", "/sources"]]);
    assert.match(validateFilm({ ...input, film })[0]?.message ?? "", /remove `timeline`/);
  });

  test("refuses a voice whose words are a folder, in either form", () => {
    const words = "timeline/";
    assert.deepEqual(found(listing([{ ...VOICE, words }]))[0], ["shape", "/sources/0/words"]);
    const input = loadFixture("valid/beat-film");
    const { id: _, ...driver } = { ...VOICE, words };
    const film = { ...(input.film as object), timeline: { driver } };
    assert.deepEqual(found({ ...input, film }), [["shape", "/timeline/driver/words"]]);
  });

  for (const id of ["beat", "data"]) {
    test(`refuses a source named ${id}`, () => {
      assert.deepEqual(found(listing([VOICE, recording(id)])), [["source", "/sources/1/id"]]);
    });
  }

  test("refuses an id used twice", () => {
    const input = listing([VOICE, recording("demo"), recording("demo")]);
    assert.deepEqual(found(input), [["source", "/sources/2/id"]]);
  });

  test("refuses a second voice and a voice with another id, saying one is supported", () => {
    const second = validateFilm(listing([VOICE, { ...VOICE, id: "host" }]));
    assert.deepEqual(
      second.map((i) => i.path),
      ["/sources/1"],
    );
    assert.match(second[0]?.message ?? "", /one voice is supported today, with the id voice/);
    const input = listing([{ ...VOICE, id: "host" }]);
    const named = validateFilm({ ...input, beats: {} }).filter((i) => i.rule === "source");
    assert.deepEqual(
      named.map((i) => i.path),
      ["/sources/0/id"],
    );
    assert.match(named[0]?.message ?? "", /one voice is supported today/);
  });

  test("refuses a kind that is not built yet", () => {
    const input = listing([{ id: "theme", kind: "song" }]);
    assert.deepEqual(found(input), [["shape", "/sources/0/kind"]]);
  });

  /** The issues when b2's `slide` cue follows `mark`. */
  const following = (mark: string) => {
    const input = listing([VOICE, recording("search-box")]);
    const b2 = Beat.parse(structuredClone(input.beats?.["b2-turn"]));
    b2.cues.slide = { mark };
    const marks = [...(input.marks ?? []), "search-box:save.1"];
    return found({ ...input, marks, beats: { ...input.beats, "b2-turn": b2 } });
  };

  test("a mark may start with any listed source's id", () => {
    assert.deepEqual(following("search-box:save.1"), []);
  });

  test("tells a mark its source does not emit from a source the film does not list", () => {
    const at = (rule: string) => [[rule, "/cues/slide"]];
    assert.deepEqual(following("search-box:save.9"), at("unknown-mark"));
    assert.deepEqual(following("data:latency.p99"), at("unknown-mark"));
    assert.deepEqual(following("screen:save.1"), at("unknown-source"));
  });
});
