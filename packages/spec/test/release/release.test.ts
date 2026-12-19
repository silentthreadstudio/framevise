import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, test } from "node:test";
import { Ajv2020 } from "ajv/dist/2020.js";
import { z } from "zod";
import {
  ComfyModel,
  jsonSchemas,
  OpenCodeFloor,
  ReleaseManifest,
  validateRelease,
} from "../../src/index.ts";

const FIXTURES = join(import.meta.dirname, "fixtures");
const fixture = (name: string): unknown =>
  JSON.parse(readFileSync(join(FIXTURES, `${name}.json`), "utf8"));
const fixtureNames = () =>
  ["valid", "invalid"].flatMap((kind) =>
    readdirSync(join(FIXTURES, kind)).map((f) => `${kind}/${f.replace(/\.json$/, "")}`),
  );
const found = (name: string) => validateRelease(fixture(name)).map((i) => [i.rule, i.path]);

/** The JSON Schema `bun run schema` writes, checked by an independent validator. */
const ajv = new Ajv2020({ strict: true, allErrors: true });
const jsonSchema = ajv.compile(jsonSchemas()["release.v0.json"]);

describe("valid release manifest", () => {
  test("passes", () => {
    assert.deepEqual(validateRelease(fixture("valid/release")), []);
  });
});

describe("invalid release manifests", () => {
  test("rejects an agent with no hash", () => {
    assert.deepEqual(found("invalid/missing-hash"), [["shape", "/agents/0/sha256"]]);
  });

  test("rejects a sha256 that is not lowercase hex", () => {
    assert.deepEqual(found("invalid/sha256-not-hex"), [["shape", "/skills/1/sha256"]]);
  });

  test("rejects a model sha256 of the wrong length", () => {
    assert.deepEqual(found("invalid/model-sha256-wrong-length"), [
      ["shape", "/requirements/workflows/still-frame/comfyModels/0/sha256"],
    ]);
  });

  test("rejects an OpenCode floor below 2.6.4", () => {
    assert.deepEqual(found("invalid/opencode-floor-below"), [["shape", "/floors/opencode"]]);
  });

  test("rejects a skill listed twice", () => {
    assert.deepEqual(found("invalid/duplicate-skill"), [["duplicate-id", "/skills/2/id"]]);
  });
});

describe("a ComfyUI model name", () => {
  /** Zod and the emitted JSON Schema must give the same answer for every name. */
  const modelSchema = ajv.compile(z.toJSONSchema(ComfyModel));
  const accepts = (name: string) => {
    const model = {
      name,
      url: "https://example.com/m.safetensors",
      sha256: "0".repeat(64),
      licence: "MIT",
    };
    const zod = ComfyModel.safeParse(model).success;
    assert.equal(
      modelSchema(model),
      zod,
      `JSON Schema and Zod disagree on ${JSON.stringify(name)}`,
    );
    return zod;
  };

  test("rejects a model named with a path", () => {
    assert.deepEqual(found("invalid/comfy-name-path"), [
      ["shape", "/requirements/workflows/still-frame/comfyModels/0/name"],
    ]);
  });

  test("is a bare file name", () => {
    for (const n of ["flux1-schnell.safetensors", "v1..2.ckpt", ".hidden.pt", "a b.pt"]) {
      assert.equal(accepts(n), true, n);
    }
  });

  test("refuses a slash, a backslash, '.' or '..' and control characters", () => {
    for (const n of [
      "",
      ".",
      "..",
      "a/b.pt",
      "/abs.pt",
      "../x.pt",
      "a\\b.pt",
      "a\u0000b",
      "a\nb",
    ]) {
      assert.equal(accepts(n), false, JSON.stringify(n));
    }
  });
});

describe("the OpenCode floor (D28)", () => {
  /** Zod and the emitted JSON Schema must give the same answer for every version. */
  const floorSchema = ajv.compile(z.toJSONSchema(OpenCodeFloor));
  const accepts = (version: string) => {
    const zod = OpenCodeFloor.safeParse(version).success;
    assert.equal(floorSchema(version), zod, `JSON Schema and Zod disagree on ${version}`);
    return zod;
  };

  test("accepts 2.6.4 and every later version", () => {
    for (const v of ["2.6.4", "2.6.9", "2.6.10", "2.7.0", "2.10.0", "3.0.0", "10.1.2"]) {
      assert.equal(accepts(v), true, v);
    }
  });

  test("refuses older versions, prereleases and malformed versions", () => {
    for (const v of [
      "2.6.3",
      "2.6.0",
      "2.5.99",
      "1.99.99",
      "0.6.4",
      "2.6.4-beta",
      "2.06.4",
      "2.6",
    ]) {
      assert.equal(accepts(v), false, v);
    }
  });
});

describe("release JSON Schema", () => {
  for (const name of fixtureNames()) {
    test(`${name}: JSON Schema and Zod agree`, () => {
      const json = fixture(name);
      assert.equal(jsonSchema(json), ReleaseManifest.safeParse(json).success);
    });
  }

  test("the valid manifest passes JSON Schema", () => {
    assert.ok(jsonSchema(fixture("valid/release")));
  });

  test("JSON Schema and Zod both refuse a __proto__ workflow key", () => {
    const base = fixture("valid/release") as { requirements: object };
    const bad = {
      ...base,
      requirements: {
        ...base.requirements,
        workflows: JSON.parse('{"__proto__": {"comfyModels": []}}'),
      },
    };
    assert.equal(jsonSchema(bad), false, "JSON Schema");
    assert.equal(ReleaseManifest.safeParse(bad).success, false, "Zod");
  });
});
