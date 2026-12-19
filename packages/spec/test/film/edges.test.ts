import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { BeatFilm, Film, type Issue, validateFilm, WindowedFilm } from "../../src/index.ts";
import { loadFixture } from "../load-fixture.ts";

const where = (issues: Issue[]) => issues.map((i) => [i.rule, i.file, i.path, i.message]);
const beatFilm = () => BeatFilm.parse(loadFixture("valid/beat-film").film);
const windowedFilm = () => WindowedFilm.parse(loadFixture("valid/windowed-film").film);

/**
 * `validateFilm` takes a parsed film.json, which never has inherited or non-enumerable keys. On such
 * hand-built objects it picks the branch from own keys and is stricter than `Film`; these pin that.
 */
describe("hand-built film objects JSON.parse never makes", () => {
  test("beats inherited from a prototype are refused, though Film accepts them", () => {
    const { beats, ...rest } = beatFilm();
    const film = Object.assign(Object.create({ beats }), rest);
    assert.equal(Film.safeParse(film).success, true);
    assert.deepEqual(where(validateFilm({ film })), [
      ["shape", "film.json", "", "a film needs beats or a composition"],
    ]);
  });

  test("a non-enumerable composition on a beat film is refused, though Film accepts it", () => {
    const film = beatFilm();
    Object.defineProperty(film, "composition", { value: windowedFilm().composition });
    assert.equal(Film.safeParse(film).success, true);
    assert.deepEqual(where(validateFilm({ film })), [
      ["shape", "film.json", "", "a film has beats or a composition, never both"],
    ]);
  });
});
