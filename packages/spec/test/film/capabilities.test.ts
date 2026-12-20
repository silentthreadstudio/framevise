/**
 * A film may override the profile default per configured capability (voice, music), bring-your-own
 * included. The field is optional and closed: an unknown capability or provider is refused, and Zod
 * and the emitted JSON Schema agree on every case.
 */
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { Ajv2020 } from "ajv/dist/2020.js";
import { Film, jsonSchemas, MusicProvider, VoiceProvider, validateFilm } from "../../src/index.ts";
import { loadFixture } from "../load-fixture.ts";

const ajv = new Ajv2020({ strict: true, allErrors: true, validateFormats: false });
const jsonSchema = ajv.compile(jsonSchemas()["film.v0.json"]);

const FILMS = ["valid/beat-film", "valid/windowed-film"];

const withCapabilities = (name: string, capabilities: unknown) => ({
  ...(loadFixture(name).film as object),
  capabilities,
});

/** Both validators give `ok` for `film`. */
function agree(film: unknown, ok: boolean, label: string) {
  assert.equal(Film.safeParse(film).success, ok, `Zod, ${label}`);
  assert.equal(jsonSchema(film), ok, `JSON Schema, ${label}`);
}

describe("film.capabilities", () => {
  for (const name of FILMS) {
    test(`${name}: a film without the field passes, so it uses the profile`, () => {
      const film = loadFixture(name).film as object;
      assert.equal(Object.hasOwn(film, "capabilities"), false);
      agree(film, true, "absent");
      assert.deepEqual(validateFilm(loadFixture(name)), []);
    });

    test(`${name}: every voice and music provider passes, bring-your-own included`, () => {
      for (const voice of VoiceProvider.options) {
        agree(withCapabilities(name, { voice }), true, `voice ${voice}`);
      }
      for (const music of MusicProvider.options) {
        agree(withCapabilities(name, { music }), true, `music ${music}`);
      }
      agree(withCapabilities(name, { voice: "user", music: "user" }), true, "both user");
      agree(withCapabilities(name, {}), true, "empty: every key uses the profile");
    });

    test(`${name}: an override reaches the parsed film`, () => {
      const film = withCapabilities(name, { voice: "local", music: "none" });
      const issues = validateFilm({ ...loadFixture(name), film });
      assert.deepEqual(issues, []);
      assert.deepEqual(Film.parse(film).capabilities, { voice: "local", music: "none" });
    });
  }

  test("an unknown capability is refused at /capabilities", () => {
    for (const key of ["stock", "captions", "sound", "image"]) {
      const film = withCapabilities("valid/beat-film", { [key]: "user" });
      agree(film, false, key);
      const issues = validateFilm({ ...loadFixture("valid/beat-film"), film });
      assert.deepEqual(
        issues.map((i) => [i.rule, i.path]),
        [["shape", "/capabilities"]],
        key,
      );
    }
  });

  test("a provider off a capability's list is refused", () => {
    const cases = [
      { voice: "gemini" },
      { voice: "" },
      { voice: "User" },
      // Local music is not a configured choice.
      { music: "local" },
      { music: "comfy-cloud" },
      { voice: null },
    ];
    for (const capabilities of cases) {
      agree(withCapabilities("valid/beat-film", capabilities), false, JSON.stringify(capabilities));
    }
  });

  test("capabilities that are not an object are refused", () => {
    for (const capabilities of [null, "user", ["voice"], 1]) {
      agree(withCapabilities("valid/beat-film", capabilities), false, JSON.stringify(capabilities));
    }
  });
});
