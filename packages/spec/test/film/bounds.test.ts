/** What a message repeats of a film from a stranger is bounded: names are cut, lists are counted. */
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { type Issue, MISSES_MAX, NAME_MAX, validateFilm } from "../../src/index.ts";
import { loadFixture } from "../load-fixture.ts";

type Json = Record<string, unknown>;
const long = "n".repeat(NAME_MAX + 1);
const cut = `${"n".repeat(40)}…`;
const bad = (n: number) => Array.from({ length: n }, () => ({ mark: "nope:x" }));
const size = (issues: Issue[]) => JSON.stringify(issues).length;

/** The beat film fixture with `change` made to its first beat and its film.json. */
function broken(change: (beat: Json, film: Json) => void): Issue[] {
  const input = loadFixture("valid/beat-film");
  const film = structuredClone(input.film) as Json & { beats: { id: string }[] };
  const beats = structuredClone(input.beats) as Record<string, Json>;
  change(beats[film.beats[0]?.id as string] as Json, film);
  return validateFilm({ film, beats, marks: input.marks });
}

describe("a name longer than 200 characters", () => {
  test("is cut, with a mark, in the path and the message", () => {
    const [issue] = broken((beat) => {
      beat.cues = { [long]: bad(1) };
    }).filter((i) => i.rule === "unknown-source");
    assert.ok(issue?.path.endsWith(`/cues/${cut}/0`), issue?.path);
  });

  test("of 200 characters is repeated whole", () => {
    const name = "n".repeat(NAME_MAX);
    const issues = broken((beat) => {
      beat.cues = { [name]: bad(1) };
    });
    assert.ok(issues.some((i) => i.path.endsWith(`/cues/${name}/0`)));
  });

  test("does not grow the answer with the name, however often it is listed", () => {
    const issues = broken((beat) => {
      beat.cues = { ["n".repeat(440_000)]: bad(600) };
    });
    assert.ok(size(issues) < 40_000, `${size(issues)} characters`);
  });

  test("is cut as a mark, a text id, a window id, a source id and an unknown key", () => {
    const issues = broken((beat, film) => {
      beat.cues = { a: { mark: `voice:${"n".repeat(1000)}` } };
      beat.text = [{ id: long, on: { t: 0 }, off: { t: 1 } }];
      film.sources = [
        { id: long, kind: "recording", tape: "a.json" },
        { id: long, kind: "recording", tape: "a.json" },
      ];
      delete film.timeline;
    });
    assert.ok(issues.length > 0);
    for (const i of issues) assert.ok(i.message.length < 600, i.message.slice(0, 100));
    const keys = broken((beat) => {
      for (let i = 0; i < 5000; i++) beat[`${long}${i}`] = 1;
    });
    assert.ok(size(keys) < 2_000, `${size(keys)} characters`);
    assert.match(keys[0]?.message ?? "", /^Unrecognized keys: "n{40}…".* and 4990 more$/);
  });
});

describe("a list of more than 100 issues", () => {
  const many = (n: number) =>
    broken((beat) => {
      beat.cues = { a: bad(n) };
    });
  /** The fixture's own references to the cues `many` replaces, each an issue too. */
  const others = many(1).length - 1;

  test("of 100 lists them all", () => {
    const issues = many(MISSES_MAX - others);
    assert.equal(issues.length, MISSES_MAX);
    assert.doesNotMatch(issues.at(-1)?.message ?? "", /more are not listed/);
  });

  test("lists 100 and says how many more there are", () => {
    const issues = many(200_000);
    assert.equal(issues.length, MISSES_MAX + 1);
    const left = 200_000 + others - MISSES_MAX;
    assert.equal(issues.at(-1)?.message, `and ${left} more are not listed: fix these first`);
  });

  test("lists one of each kind first, so none hides behind another", () => {
    const issues = broken((beat) => {
      beat.cues = { a: bad(500) };
      beat.text = [{ id: "nowhere", on: { t: 0 }, off: { t: 1 } }];
    });
    assert.ok(issues.some((i) => i.rule === "unknown-text"));
  });
});
