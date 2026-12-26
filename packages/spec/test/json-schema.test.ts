import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, test } from "node:test";
import { Ajv2020 } from "ajv/dist/2020.js";
import {
  Beat,
  Film,
  GateDecisions,
  JSON_SCHEMAS,
  jsonSchemas,
  type SchemaFile,
} from "../src/index.ts";
import { FIXTURES, fixtureNames } from "./load-fixture.ts";

const readJson = (path: string): unknown => JSON.parse(readFileSync(path, "utf8"));

/** The JSON Schema `bun run schema` would write, checked by an independent validator. */
const emitted = jsonSchemas();
const ajv = new Ajv2020({ strict: true, allErrors: true, validateFormats: false });
const compile = (file: SchemaFile) => ajv.compile(emitted[file]);

describe("emitted JSON Schema", () => {
  test("every file compiles as strict JSON Schema 2020-12", () => {
    for (const file of Object.keys(JSON_SCHEMAS) as SchemaFile[]) assert.ok(compile(file), file);
  });
});

describe("JSON Schema validates the same fixtures (AC8)", () => {
  const film = compile("film.v0.json");
  const beat = compile("beat.v0.json");

  for (const name of fixtureNames()) {
    test(`${name}: JSON Schema and Zod agree on the shape of every file`, () => {
      const dir = join(FIXTURES, name);
      const filmJson = readJson(join(dir, "film.json"));
      assert.equal(film(filmJson), Film.safeParse(filmJson).success, "film.json");
      for (const id of beatIds(dir)) {
        const beatJson = readJson(join(dir, "beats", id, "beat.json"));
        assert.equal(beat(beatJson), Beat.safeParse(beatJson).success, `beats/${id}/beat.json`);
      }
    });
  }

  test("the valid fixtures pass JSON Schema", () => {
    for (const name of ["valid/beat-film", "valid/windowed-film"]) {
      const dir = join(FIXTURES, name);
      assert.ok(film(readJson(join(dir, "film.json"))), name);
      for (const id of beatIds(dir)) assert.ok(beat(readJson(join(dir, "beats", id, "beat.json"))));
    }
  });

  test("JSON Schema and Zod both refuse a __proto__ key in a record", () => {
    const base = readJson(join(FIXTURES, "valid/beat-film/beats/b1-open/beat.json")) as object;
    for (const field of ["cues", "triggers", "roots"]) {
      const value = field === "roots" ? '"x.html"' : '{"t": 1}';
      const bad = { ...base, [field]: JSON.parse(`{"__proto__": ${value}}`) };
      assert.equal(beat(bad), false, `JSON Schema, ${field}`);
      assert.equal(Beat.safeParse(bad).success, false, `Zod, ${field}`);
    }
  });

  test("JSON Schema and Zod agree on cue times per format", () => {
    const base = readJson(join(FIXTURES, "valid/beat-film/beats/b2-turn/beat.json")) as {
      cues: object;
      triggers: object;
      sfx: { at: unknown }[];
    };
    const typeSum = { t: 0.92, formats: { "9x16": { t: 1.12 }, "1x1": { t: 1.12 } } };
    const withCue = (cue: unknown) => ({ ...base, cues: { ...base.cues, x: cue } });
    const cases: [string, unknown, boolean][] = [
      ["a t with times per format", withCue(typeSum), true],
      [
        "a mark with times per format",
        withCue({ mark: "voice:w16.start", formats: { "1x1": { mark: "voice:w16.end" } } }),
        true,
      ],
      ["an empty map", withCue({ t: 1, formats: {} }), true],
      ["a format no film can declare", withCue({ t: 1, formats: { "4x3": { t: 2 } } }), false],
      ["a map with no single time", withCue({ formats: { "9x16": { t: 1 } } }), false],
      ["a bare number per format", withCue({ t: 1, formats: { "9x16": 1.12 } }), false],
      ["a map inside a format's time", withCue({ t: 1, formats: { "9x16": typeSum } }), false],
      ["a map on a listed time", withCue([{ t: 1 }, typeSum]), false],
      [
        "a __proto__ format",
        withCue({ t: 1, formats: JSON.parse('{"__proto__": {"t": 2}}') }),
        false,
      ],
      ["a 4:5 time", withCue({ t: 1, formats: { "4x5": { t: 2 } } }), true],
      ["a map on a trigger", { ...base, triggers: { x: typeSum } }, false],
      ["a map on an effect", { ...base, sfx: [{ ...base.sfx[0], at: typeSum }] }, false],
    ];
    for (const [label, candidate, ok] of cases) {
      assert.equal(beat(candidate), ok, `JSON Schema, ${label}`);
      assert.equal(Beat.safeParse(candidate).success, ok, `Zod, ${label}`);
    }
  });

  for (const name of ["valid/beat-film", "valid/windowed-film"]) {
    test(`${name}: JSON Schema and Zod agree on what draws the pages, and its version`, () => {
      const base = readJson(join(FIXTURES, name, "film.json")) as Record<string, unknown>;
      const cases: [unknown, boolean][] = [
        [{ hyperframes: "0.10.52" }, true],
        [{ hyperframes: "1.0.0" }, true],
        [undefined, false],
        [{}, false],
        [{ hyperframes: "0.10" }, false],
        [{ hyperframes: "v0.10.52" }, false],
        [{ hyperframes: "0.10.52-beta.1" }, false],
        [{ hyperframes: "0.010.52" }, false],
        [{ hyperframes: "latest" }, false],
        // What a pattern anchored loosely would let through to the CLI's argv.
        [{ hyperframes: "0.10.52\n" }, false],
        [{ hyperframes: "0.10.52 --help" }, false],
        [{ hyperframes: "--help" }, false],
        // Digits outside ASCII: Arabic-Indic and full-width.
        [{ hyperframes: "\u0661.\u0662.\u0663" }, false],
        [{ hyperframes: "\uff11.\uff12.\uff13" }, false],
        [{ hyperframes: "0.10.52", remotion: "4.0.0" }, false],
        // A film whose pages framevise draws; never both, as one film has one kind of page.
        [{ page: "1.0.0" }, true],
        [{ page: "1.0" }, false],
        [{ page: "1.0.0\n" }, false],
        [{ page: 1 }, false],
        [{ page: "1.0.0", hyperframes: "0.10.52" }, false],
      ];
      for (const [runners, ok] of cases) {
        const candidate = { ...base, runners };
        if (runners === undefined) delete candidate.runners;
        const label = JSON.stringify(runners);
        assert.equal(film(candidate), ok, `JSON Schema, ${label}`);
        assert.equal(Film.safeParse(candidate).success, ok, `Zod, ${label}`);
      }
    });
  }

  test("JSON Schema rejects a film with both beats and a composition", () => {
    assert.equal(film(readJson(join(FIXTURES, "invalid/beats-and-composition/film.json"))), false);
  });
});

describe("JSON Schema and Zod agree on a gate's decisions file", () => {
  const decisions = compile("decisions.v0.json");
  const at = "2026-12-20T10:00:00Z";
  const options = [
    { id: "a", line: "the census figure, cited" },
    { id: "b", line: "the survey figure" },
  ];
  const file = (...list: unknown[]) => ({
    gate_id: "toy.research",
    stage: "research",
    status: "decided",
    decisions: list,
  });
  const cases: [string, unknown, boolean][] = [
    ["a decision with no options, as written before them", file({ verdict: "approve", at }), true],
    ["options shown and one picked", file({ verdict: "approve", at, options, pick: "b" }), true],
    ["options shown and none picked", file({ verdict: "changes", at, options }), true],
    [
      "a skipped gate with no decisions",
      {
        gate_id: "toy.research",
        stage: "research",
        status: "skipped",
        reason: "lab",
        decisions: [],
      },
      true,
    ],
    ["an empty options list", file({ verdict: "approve", at, options: [] }), false],
    [
      "an option over two lines",
      file({ verdict: "approve", at, options: [{ id: "a", line: "one\ntwo" }] }),
      false,
    ],
    ["an option with no line", file({ verdict: "approve", at, options: [{ id: "a" }] }), false],
    [
      "an option id that is not a slug",
      file({ verdict: "approve", at, options: [{ id: "A", line: "x" }] }),
      false,
    ],
    ["a pick that is not a slug", file({ verdict: "approve", at, options, pick: "B b" }), false],
    ["an unknown key on a decision", file({ verdict: "approve", at, chose: "a" }), false],
    [
      "an unknown key on an option",
      file({ verdict: "approve", at, options: [{ id: "a", line: "x", z: 1 }] }),
      false,
    ],
    ["an empty pick", file({ verdict: "approve", at, options, pick: "" }), false],
    // Rules across items are the engine's, not the shape's: both schemas let these through.
    [
      "a repeated option id",
      file({ verdict: "approve", at, options: [...options, { id: "a", line: "y" }] }),
      true,
    ],
    ["a pick not among the options", file({ verdict: "approve", at, options, pick: "z" }), true],
  ];
  for (const [label, candidate, ok] of cases) {
    test(label, () => {
      assert.equal(decisions(candidate), ok, "JSON Schema");
      assert.equal(GateDecisions.safeParse(candidate).success, ok, "Zod");
    });
  }

  /** An option line: anything but the characters the CLI refuses. */
  const lines: [string, string, boolean][] = [
    ["an astral character", "\u{1F600} the grin", true],
    ["a CR alone", "one\rtwo", false],
    ["a trailing LF", "one\n", false],
    ["a tab", "one\ttwo", false],
    ["an escape sequence", "\u001b[31mred", false],
    ["DEL", "one\u007f", false],
    ["NEL", "one\u0085two", false],
    ["a zero width space", "one\u200btwo", false],
    ["a line separator", "one\u2028two", false],
    ["a paragraph separator", "one\u2029two", false],
    ["a right-to-left override", "\u202eevil", false],
    ["a left-to-right isolate", "\u2066evil", false],
    ["a pop directional isolate", "evil\u2069", false],
  ];
  for (const [label, line, ok] of lines) {
    test(`an option line with ${label}`, () => {
      const candidate = file({ verdict: "approve", at, options: [{ id: "a", line }] });
      assert.equal(decisions(candidate), ok, "JSON Schema");
      assert.equal(GateDecisions.safeParse(candidate).success, ok, "Zod");
    });
  }
});

function beatIds(dir: string): string[] {
  try {
    return readdirSync(join(dir, "beats"));
  } catch {
    return [];
  }
}
