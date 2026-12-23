/**
 * A manifest row names what its job did (a closed list of capabilities) and who ran it (an open
 * provider id, checked by pattern). Zod and the emitted JSON Schema must agree on both.
 */
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { Ajv2020 } from "ajv/dist/2020.js";
import { Asset, jsonSchemas } from "../../src/index.ts";

const ajv = new Ajv2020({ strict: true, allErrors: true, validateFormats: false });
const jsonSchema = ajv.compile(jsonSchemas()["asset.v0.json"]);

const row = {
  id: "art-coats",
  kind: "image",
  files: [{ path: "art/coats.png", sha256: "a".repeat(64) }],
  tool: "comfyui",
  capability: "image",
  provider: "comfy-cloud",
  cost: { credits: 12, provider: "comfy-cloud" },
  licence: { id: "unknown", commercial: "unknown" },
  made: { at: "2026-12-18T21:10:21Z" },
};

/** Both validators give `ok` for `candidate`. */
function agree(candidate: unknown, ok: boolean, label: string) {
  assert.equal(Asset.safeParse(candidate).success, ok, `Zod, ${label}`);
  assert.equal(jsonSchema(candidate), ok, `JSON Schema, ${label}`);
}

describe("an asset's capability and provider", () => {
  test("a row with a listed capability and a provider id passes both", () => {
    agree(row, true, "the base row");
  });

  test("a provider no list names is accepted", () => {
    for (const provider of ["gemini", "comfyui-local", "hyperframes", "user", "studio-x2"]) {
      agree({ ...row, provider }, true, provider);
    }
  });

  test("a provider that is not a slug id is refused", () => {
    for (const provider of ["", "Comfy-Cloud", "comfy_cloud", "comfy cloud", "-x", "x-", "a--b"]) {
      agree({ ...row, provider }, false, JSON.stringify(provider));
    }
  });

  test("every listed capability passes and one off the list is refused", () => {
    for (const capability of Asset.shape.capability.options) {
      agree({ ...row, capability }, true, capability);
    }
    agree({ ...row, capability: "hologram" }, false, "hologram");
    // How a file arrived is its provider (`user`), never its capability.
    agree({ ...row, capability: "import" }, false, "import");
  });

  test("a row missing either field is refused", () => {
    const { capability: _c, ...noCapability } = row;
    const { provider: _p, ...noProvider } = row;
    agree(noCapability, false, "no capability");
    agree(noProvider, false, "no provider");
  });

  test("the billing provider is an optional provider id, free to differ from the maker", () => {
    const billed = (cost: object) => ({ ...row, cost });
    agree(billed({ credits: 0 }), true, "none");
    agree(billed({ credits: 3, provider: "comfy-cloud" }), true, "the same as the maker");
    agree(
      { ...billed({ credits: 3, provider: "comfy-cloud" }), provider: "user" },
      true,
      "another",
    );
    for (const provider of ["", "Comfy Cloud", "comfy_cloud", "a--b"]) {
      agree(billed({ credits: 3, provider }), false, `billed by ${JSON.stringify(provider)}`);
    }
  });

  test("a font is a kind and a capability", () => {
    agree({ ...row, kind: "font", capability: "font" }, true, "a font");
  });

  test("a source may name its author and the day it was read, and need name neither", () => {
    const from = (source: object) => ({ ...row, source });
    agree(from({ url: "https://example.org/a" }), true, "an older row");
    agree(from({ author: "Ann Lee", read: "2026-12-23" }), true, "both");
    agree(from({ read: "yesterday" }), false, "a day that is none");
    agree(from({ maker: "Ann Lee" }), false, "another field");
  });

  test("an old row's backend is not the current shape: the engine maps it as it reads", () => {
    const { capability: _c, provider: _p, ...rest } = row;
    agree({ ...rest, backend: "comfy-cloud" }, false, "backend instead");
    agree({ ...row, backend: "comfy-cloud" }, false, "backend beside");
  });
});
