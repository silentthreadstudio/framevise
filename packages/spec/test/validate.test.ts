import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
  Beat,
  BeatFilm,
  type FilmInput,
  runnerOf,
  validateFilm,
  WindowedFilm,
} from "../src/index.ts";
import { loadFixture } from "./load-fixture.ts";

const rules = (input: FilmInput) => validateFilm(input).map((i) => i.rule);

/** The windowed fixture's film.json, parsed, to change one field per test. */
const windowedFilm = () => WindowedFilm.parse(loadFixture("valid/windowed-film").film);

describe("valid films (AC8)", () => {
  test("a beat film passes", () => {
    assert.deepEqual(validateFilm(loadFixture("valid/beat-film")), []);
  });

  test("a windowed film passes; touching windows do not overlap", () => {
    assert.deepEqual(validateFilm(loadFixture("valid/windowed-film")), []);
  });
});

describe("invalid films (AC8)", () => {
  test("rejects a beat with no root for a declared format", () => {
    const issues = validateFilm(loadFixture("invalid/missing-format"));
    assert.deepEqual(
      issues.map((i) => [i.rule, i.file, i.path]),
      [["format-root", "beats/b2-turn/beat.json", "/roots/9x16"]],
    );
  });

  test("rejects a cue that names an unknown mark", () => {
    const issues = validateFilm(loadFixture("invalid/unknown-mark"));
    assert.deepEqual(
      issues.map((i) => [i.rule, i.file, i.path]),
      [["unknown-mark", "beats/b2-turn/beat.json", "/cues/slide"]],
    );
  });

  test("rejects a cue time for one format that names an unknown mark", () => {
    const input = loadFixture("valid/beat-film");
    const beats = structuredClone(input.beats) as Record<string, Beat>;
    const b2 = Beat.parse(beats["b2-turn"]);
    b2.cues.typeSum = { t: 0.92, formats: { "9x16": { mark: "voice:w99.start" } } };
    const issues = validateFilm({ ...input, beats: { ...beats, "b2-turn": b2 } });
    assert.deepEqual(
      issues.map((i) => [i.rule, i.file, i.path]),
      [["unknown-mark", "beats/b2-turn/beat.json", "/cues/typeSum/formats/9x16"]],
    );
  });

  test("rejects a cue time for a format the film does not declare, once", () => {
    const input = loadFixture("valid/beat-film");
    const beats = structuredClone(input.beats) as Record<string, Beat>;
    const b2 = Beat.parse(beats["b2-turn"]);
    b2.cues.typeSum = {
      t: 0.92,
      formats: { "9x16": { t: 1.12 }, "1x1": { mark: "voice:w99.end" } },
    };
    const issues = validateFilm({ ...input, beats: { ...beats, "b2-turn": b2 } });
    assert.deepEqual(
      issues.map((i) => [i.rule, i.file, i.path]),
      [["undeclared-format", "beats/b2-turn/beat.json", "/cues/typeSum/formats/1x1"]],
    );
  });

  test("escapes the cue name in a per-format time's pointer", () => {
    const input = loadFixture("valid/beat-film");
    const beats = structuredClone(input.beats) as Record<string, Beat>;
    const b2 = Beat.parse(beats["b2-turn"]);
    b2.cues["a/b~c"] = { t: 1, formats: { "9x16": { mark: "voice:w99.start" } } };
    const issues = validateFilm({ ...input, beats: { ...beats, "b2-turn": b2 } });
    assert.deepEqual(
      issues.map((i) => [i.rule, i.path]),
      [["unknown-mark", "/cues/a~1b~0c/formats/9x16"]],
    );
  });

  test("rejects overlapping beat windows", () => {
    const issues = validateFilm(loadFixture("invalid/overlapping-windows"));
    assert.deepEqual(
      issues.map((i) => [i.rule, i.path]),
      [["window-overlap", "/composition/windows/1"]],
    );
  });

  test("rejects a film that pins no HyperFrames version, by shape", () => {
    const input = loadFixture("valid/beat-film");
    const film = structuredClone(input.film) as { runners: Record<string, unknown> };
    delete film.runners.hyperframes;
    const issues = validateFilm({ ...input, film });
    assert.deepEqual(
      issues.map((i) => [i.rule, i.file]),
      [["shape", "film.json"]],
    );
    // One sentence that names both, not the "Invalid input" of a union.
    assert.match(
      issues[0]?.message ?? "",
      /^pin what draws the pages, one of "hyperframes" and "page"/,
    );
  });

  test("a film's pin says which kind its pages are, and their version", () => {
    assert.deepEqual(runnerOf({ hyperframes: "0.10.52" }), {
      kind: "hyperframes",
      version: "0.10.52",
    });
    assert.deepEqual(runnerOf({ page: "1.0.0" }), { kind: "page", version: "1.0.0" });
  });

  test("rejects a film with both beats and a composition, by shape", () => {
    const found = rules(loadFixture("invalid/beats-and-composition"));
    assert.ok(found.length > 0);
    assert.ok(found.every((r) => r === "shape"));
  });
});

describe("cross-file rules", () => {
  test("a window inside a longer one overlaps even when its neighbour does not", () => {
    const film = windowedFilm();
    film.composition.windows = [
      { id: "long", from: 0, to: 10 },
      { id: "short", from: 2, to: 3 },
      { id: "late", from: 5, to: 6 },
    ];
    assert.deepEqual(rules({ film }), ["window-overlap", "window-overlap"]);
  });

  test("a window that ends before it starts is rejected", () => {
    const film = windowedFilm();
    film.composition.windows = [{ id: "back", from: 4, to: 2 }];
    assert.deepEqual(rules({ film }), ["window-range"]);
  });

  test("a composition needs a root for every declared format", () => {
    const film = windowedFilm();
    delete film.composition.roots["1x1"];
    const issues = validateFilm({ film });
    assert.deepEqual(
      issues.map((i) => [i.rule, i.path]),
      [["format-root", "/composition/roots/1x1"]],
    );
  });

  test("a declared beat with no beat.json is reported", () => {
    const input = loadFixture("valid/beat-film");
    delete input.beats["b2-turn"];
    assert.deepEqual(rules(input), ["missing-beat"]);
  });

  test("a declared beat named like an Object property, with no beat.json, is missing", () => {
    const input = loadFixture("valid/beat-film");
    const film = BeatFilm.parse(input.film);
    film.beats.push({ id: "constructor", dur: 2, dir: "beats/constructor/" });
    const issues = validateFilm({ ...input, film });
    assert.deepEqual(
      issues.map((i) => [i.rule, i.file]),
      [["missing-beat", "beats/constructor/beat.json"]],
    );
  });

  test("a beat id declared twice is reported", () => {
    const input = loadFixture("valid/beat-film");
    const film = BeatFilm.parse(input.film);
    film.beats.push({ id: "b1-open", dur: 2, dir: "beats/b1-open/" });
    assert.deepEqual(rules({ ...input, film }), ["duplicate-id"]);
  });

  test("a mark naming a cue the other beat does not have is unknown", () => {
    const input = loadFixture("valid/beat-film");
    const beat = Beat.parse(input.beats["b2-turn"]);
    beat.cues.echo = { mark: "beat:b1-open.cue:missing" };
    assert.deepEqual(rules({ ...input, beats: { ...input.beats, "b2-turn": beat } }), [
      "unknown-mark",
    ]);
  });

  test("a cue or trigger keyed __proto__ is refused, not dropped", () => {
    const input = loadFixture("valid/beat-film");
    for (const field of ["cues", "triggers"]) {
      const beat = structuredClone(input.beats["b1-open"]) as Record<string, unknown>;
      beat[field] = JSON.parse('{"__proto__": {"mark": "voice:w404.start"}}');
      const issues = validateFilm({ ...input, beats: { ...input.beats, "b1-open": beat } });
      assert.deepEqual(
        issues.map((i) => [i.rule, i.file, i.path]),
        [["shape", "beats/b1-open/beat.json", `/${field}/__proto__`]],
        field,
      );
    }
  });

  test("shape errors in a beat.json name that file", () => {
    const input = loadFixture("valid/beat-film");
    const beat = structuredClone(input.beats["b1-open"]) as { sfx: [{ gainDb: unknown }] };
    beat.sfx[0].gainDb = "loud";
    const issues = validateFilm({ ...input, beats: { ...input.beats, "b1-open": beat } });
    assert.deepEqual(
      issues.map((i) => [i.rule, i.file, i.path]),
      [["shape", "beats/b1-open/beat.json", "/sfx/0/gainDb"]],
    );
  });
});
