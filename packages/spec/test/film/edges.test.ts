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

describe("picking the branch first", () => {
  test("turns the union's root Invalid input for fps 29 into an issue at /fps", () => {
    const film = Object.assign(beatFilm(), { fps: 29 });
    assert.deepEqual(
      Film.safeParse(film).error?.issues.map((i) => [i.path, i.message]),
      [[[], "Invalid input"]],
    );
    assert.deepEqual(where(validateFilm({ film })), [
      ["shape", "film.json", "/fps", "Invalid option: expected one of 24|25|30|60"],
    ]);
  });

  test("parses a valid film to the same data as Film", () => {
    for (const film of [beatFilm(), windowedFilm()]) {
      const branch = "composition" in film ? WindowedFilm : BeatFilm;
      assert.deepEqual(branch.parse(film), Film.parse(film));
    }
  });

  const cases: [name: string, film: unknown, issues: string[][]][] = [
    [
      "a windowed film with beats: undefined",
      { ...windowedFilm(), beats: undefined },
      [["shape", "film.json", "", "a film has beats or a composition, never both"]],
    ],
    [
      "a beat film with composition: undefined",
      { ...beatFilm(), composition: undefined },
      [["shape", "film.json", "", "a film has beats or a composition, never both"]],
    ],
    [
      "a beat film whose beats are own but not enumerable",
      (() => {
        const { beats, ...rest } = beatFilm();
        return Object.defineProperty(rest, "beats", { value: beats });
      })(),
      [],
    ],
    [
      "an array",
      [beatFilm()],
      [["shape", "film.json", "", "Invalid input: expected object, received array"]],
    ],
    [
      "a string",
      "film",
      [["shape", "film.json", "", "Invalid input: expected object, received string"]],
    ],
    ["a Proxy of a beat film", new Proxy(beatFilm(), {}), []],
  ];
  for (const [name, film, issues] of cases) {
    test(`agrees with Film on ${name}`, () => {
      const input = { ...loadFixture("valid/beat-film"), film };
      assert.deepEqual(where(validateFilm(input)), issues);
      assert.equal(Film.safeParse(film).success, issues.length === 0);
    });
  }
});
