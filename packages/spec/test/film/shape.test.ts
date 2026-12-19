import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { type Issue, validateFilm } from "../../src/index.ts";
import { loadFixture } from "../load-fixture.ts";

const where = (issues: Issue[]) => issues.map((i) => [i.rule, i.file, i.path]);

describe("film.json shape errors name the field and the reason", () => {
  for (const name of ["valid/beat-film", "valid/windowed-film"]) {
    test(`${name}: an fps of 29 is reported at /fps`, () => {
      const film = structuredClone(loadFixture(name).film) as Record<string, unknown>;
      film.fps = 29;
      const issues = validateFilm({ ...loadFixture(name), film });
      assert.deepEqual(where(issues), [["shape", "film.json", "/fps"]]);
      assert.match(issues[0]?.message ?? "", /24.*25.*30.*60/);
    });

    test(`${name}: a format keyed __proto__ is reported at /formats/__proto__`, () => {
      const film = structuredClone(loadFixture(name).film) as Record<string, unknown>;
      film.formats = JSON.parse('{"__proto__": {"w": 1920, "h": 1080}}');
      const issues = validateFilm({ ...loadFixture(name), film });
      assert.deepEqual(where(issues), [["shape", "film.json", "/formats/__proto__"]]);
      assert.match(issues[0]?.message ?? "", /__proto__/);
    });
  }

  test("a film with both beats and a composition says so at the root", () => {
    const issues = validateFilm(loadFixture("invalid/beats-and-composition"));
    assert.deepEqual(where(issues), [["shape", "film.json", ""]]);
    assert.match(issues[0]?.message ?? "", /never both/);
  });

  test("a film with neither beats nor a composition says so at the root", () => {
    const film = structuredClone(loadFixture("valid/beat-film").film) as Record<string, unknown>;
    delete film.beats;
    const issues = validateFilm({ film });
    assert.deepEqual(where(issues), [["shape", "film.json", ""]]);
    assert.match(issues[0]?.message ?? "", /beats or a composition/);
  });

  test("a film.json that is not an object is refused at the root", () => {
    const issues = validateFilm({ film: null });
    assert.deepEqual(where(issues), [["shape", "film.json", ""]]);
    assert.match(issues[0]?.message ?? "", /object/);
  });
});
