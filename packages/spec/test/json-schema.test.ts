import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, test } from "node:test";
import { Ajv2020 } from "ajv/dist/2020.js";
import { Beat, Film, JSON_SCHEMAS, jsonSchemas, type SchemaFile } from "../src/index.ts";
import { FIXTURES, fixtureNames } from "./load-fixture.ts";

const SCHEMA_DIR = join(import.meta.dirname, "..", "schema");
const readJson = (path: string): unknown => JSON.parse(readFileSync(path, "utf8"));

/** An independent validator reads the committed files, not the Zod schemas. */
const ajv = new Ajv2020({ strict: true, allErrors: true, validateFormats: false });
const committed = (file: SchemaFile) => ajv.compile(readJson(join(SCHEMA_DIR, file)) as object);

describe("emitted JSON Schema", () => {
  test("the committed files match what the Zod schemas emit (run `bun run schema`)", () => {
    assert.deepEqual(readdirSync(SCHEMA_DIR).sort(), Object.keys(JSON_SCHEMAS).sort());
    for (const [file, schema] of Object.entries(jsonSchemas())) {
      assert.deepEqual(readJson(join(SCHEMA_DIR, file)), schema, file);
    }
  });

  test("every file compiles as strict draft 2020-12", () => {
    for (const file of Object.keys(JSON_SCHEMAS) as SchemaFile[]) assert.ok(committed(file), file);
  });
});

describe("JSON Schema validates the same fixtures (AC8)", () => {
  const film = committed("film.v0.json");
  const beat = committed("beat.v0.json");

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

  test("JSON Schema rejects a film with both beats and a composition", () => {
    assert.equal(film(readJson(join(FIXTURES, "invalid/beats-and-composition/film.json"))), false);
  });
});

function beatIds(dir: string): string[] {
  try {
    return readdirSync(join(dir, "beats"));
  } catch {
    return [];
  }
}
