/** What a message repeats of a film from a stranger is bounded: names are cut, lists are counted. */
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
  type Issue,
  MISSES_MAX,
  Misses,
  NAME_MAX,
  shortName,
  validateFilm,
} from "../../src/index.ts";
import { loadFixture } from "../load-fixture.ts";

type Json = Record<string, unknown>;
const long = "n".repeat(NAME_MAX + 1);
const cut = `${"n".repeat(24)}…${"n".repeat(15)}`;
const bad = (n: number) => Array.from({ length: n }, () => ({ mark: "nope:x" }));
const size = (issues: Issue[]) => JSON.stringify(issues).length;

const film1 = () => structuredClone(loadFixture("valid/beat-film").film) as Json;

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
    assert.match(keys[0]?.message ?? "", /^Unrecognized keys: "n{24}…n+0".* and 4990 more$/);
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
    // The second beat's text comes after all of the first beat's marks.
    const input = loadFixture("valid/beat-film");
    const beats = structuredClone(input.beats) as Record<string, Json>;
    const [first, second] = (input.film as { beats: { id: string }[] }).beats.map((b) => b.id);
    (beats[first as string] as Json).cues = { a: bad(500) };
    (beats[second as string] as Json).text = [{ id: "nowhere", on: { t: 0 }, off: { t: 1 } }];
    const issues = validateFilm({ film: input.film, beats, marks: input.marks });
    assert.ok(issues.some((i) => i.rule === "unknown-text"));
  });

  test("counts on a line of its own, under film.json", () => {
    const count = many(500).at(-1);
    assert.deepEqual([count?.rule, count?.file, count?.path], ["more", "film.json", ""]);
  });

  test("holds no more than it lists", () => {
    const misses = new Misses();
    let written = 0;
    for (let i = 0; i < 10_000; i++) {
      misses.add("r", () => {
        written++;
        return { rule: "r", file: "f", path: "", message: "m" };
      });
    }
    assert.equal(misses.held, MISSES_MAX);
    assert.equal(written, MISSES_MAX, "a miss past the cap is written");
  });
});

/** A caller may keep only the faults of film.json's own form, as `submit` does. */
describe("the faults of shape and sources", () => {
  const form = (issues: Issue[]) => issues.filter((i) => i.rule === "shape" || i.rule === "source");
  const reserved = { id: "beat", kind: "recording", tape: "t" };
  const beats = Array.from({ length: 150 }, (_, i) => ({ id: `b${i}`, dur: 1, dir: "x" }));
  const film = () => {
    const f = structuredClone(loadFixture("valid/beat-film").film) as Json;
    delete f.timeline;
    return f;
  };

  test("are not counted short by the other issues", () => {
    const [only, ...more] = form(validateFilm({ film: { ...film(), beats, sources: [reserved] } }));
    assert.match(only?.message ?? "", /is reserved/);
    assert.deepEqual(more, []);
  });

  test("are not hidden behind the other issues", () => {
    const intendedBlack = Array.from({ length: 120 }, () => ({ from: 3, to: 1 }));
    const sources = Array.from({ length: 4 }, () => reserved);
    const issues = validateFilm({ film: { ...film(), intendedBlack, sources } });
    assert.equal(form(issues).length, 7);
  });

  test("are counted by themselves when they are too many", () => {
    const sources = Array.from({ length: 150 }, () => reserved);
    const listed = form(validateFilm({ film: { ...film(), sources } }));
    assert.equal(listed.length, MISSES_MAX + 1);
    // 150 reserved ids, 149 used twice and one for more voices than a film lists.
    assert.equal(
      listed.at(-1)?.message,
      "and 200 more shape or source faults are not listed: fix these first",
    );
  });
});

describe("a cut name", () => {
  const whole = (s: string) => (s as string & { isWellFormed(): boolean }).isWellFormed();
  const graphemes = (s: string) => [...new Intl.Segmenter().segment(s)].map((x) => x.segment);

  test("keeps both ends, so names alike at the start stay apart", () => {
    const start = "opening-title-of-a-very-long-chapter-".repeat(6);
    assert.notEqual(shortName(`${start}left`), shortName(`${start}right`));
  });

  for (const [what, one] of [
    ["emoji", "\u{1F600}"],
    ["accented letter", "e\u0301"],
    ["family", "\u{1F468}\u200d\u{1F469}\u200d\u{1F467}"],
    ["flag", "\u{1F1E8}\u{1F1F4}"],
  ] as const) {
    test(`splits no ${what}`, () => {
      for (const lead of ["", "a", "ab", "abc"]) {
        // Past a thousand flags, how they pair up is not looked for.
        for (const size of [150, what === "flag" ? 800 : 20_000]) {
          const cut = shortName(`${lead}${one.repeat(size)}`);
          assert.ok(whole(cut) && cut.length <= 40, cut);
          const [head = "", tail = ""] = cut.split("\u2026");
          for (const x of graphemes(head.slice(lead.length))) assert.equal(x, one);
          for (const x of graphemes(tail)) assert.equal(x, one);
        }
      }
    });
  }

  test("splits no flag before a tail that starts anywhere in one", () => {
    const flag = "\u{1F1E8}\u{1F1F4}";
    for (const trail of ["", "a", "ab", "abc", "abcd", "abcde"]) {
      const [, tail = ""] = shortName(`${flag.repeat(200)}${trail}`).split("\u2026");
      for (const x of graphemes(tail.slice(0, tail.length - trail.length))) assert.equal(x, flag);
    }
  });

  /** `name`, and how many of its characters have been read: all of them for any use not listed. */
  function counted(name: string): { name: string; read: () => number } {
    let read = 0;
    const spied = new Proxy(Object(name) as string & object, {
      get(_, key) {
        if (key === "length") return name.length;
        const own = (name as unknown as Record<PropertyKey, unknown>)[key];
        if (typeof own !== "function") {
          read += name.length;
          return own;
        }
        return (...args: unknown[]) => {
          const got = own.apply(name, args);
          if (key === "charCodeAt" || key === "codePointAt") read += 1;
          else read += key === "slice" ? got.length : name.length;
          return got;
        };
      },
    });
    return { name: spied, read: () => read };
  }

  test("reads as much of one long name as of another, whatever it is made of", () => {
    for (const [what, one] of [
      ["plain letters", "n"],
      ["flags", "\u{1F1E8}\u{1F1F4}"],
      ["accents on one letter", "\u0301"],
      ["joined emoji", "\u{1F468}\u200d"],
    ] as const) {
      // Both are longer than any stretch a cut reads, a thousand flags being the longest.
      const [short, longer] = [10_000, 440_000].map((size) => {
        const whole = one.repeat(size / one.length);
        const spied = counted(whole);
        assert.equal(shortName(spied.name), shortName(whole), what);
        return spied.read();
      });
      assert.ok(short, what);
      assert.equal(longer, short, what);
    }
  });

  test("stays short when one character is longer than the cut", () => {
    const cut = shortName(`a${"\u0301".repeat(100_000)}`);
    assert.ok(cut.length <= 40 && cut.length > 20, String(cut.length));
  });

  test("is cut as a window id, a text id and a source id", () => {
    const long = `${"w".repeat(300)}`;
    const said = `"${shortName(long)}"`;
    const f = film1();
    const windows = [
      { id: long, from: 2, to: 1 },
      { id: long, from: 0, to: 5 },
    ];
    const composition = { roots: {}, windows };
    const { beats: _, ...rest } = f;
    const windowed = validateFilm({ film: { ...rest, composition } }).map((i) => i.message);
    assert.ok(windowed.includes(`window ${said} ends at 1, not after its start at 2`));
    assert.ok(windowed.includes(`window id ${said} is used twice`));
    const text = broken((beat) => {
      beat.text = [{ id: long, on: { t: 0 }, off: { t: 1 } }];
    }).map((i) => i.message);
    assert.ok(text.includes(`${said} is not a key of world.text in film.json`));
    delete (f as Json).timeline;
    const voice = { id: long, kind: "voice", take: "t", words: "w.json" };
    const sources = [{ ...voice, aligner: { model: "m", stepMs: 80 } }];
    const plays = [{ source: long, segments: [{ from: 1, to: 1, at: 0 }] }];
    const [first, ...others] = f.beats as Json[];
    const { voice: __, ...entry } = first as Json;
    const played = { ...f, sources, beats: [{ ...entry, plays }, ...others] };
    const named = validateFilm({ film: played }).map((i) => i.message);
    assert.ok(
      named.some((m) => m.includes(`source ${said}: segment 0 ends at 1 s`)),
      named.join("\n"),
    );
    const other = "v".repeat(300);
    const overlapping = [
      { id: other, from: 0, to: 5 },
      { id: long, from: 1, to: 6 },
    ];
    const film = { ...rest, composition: { roots: {}, windows: overlapping } };
    const inside = `window ${said} starts at 1, inside window "${shortName(other)}" (0-5)`;
    assert.ok(validateFilm({ film }).some((i) => i.message === inside));
    const twice = validateFilm({ film: { ...f, sources: [...sources, ...sources] } });
    assert.ok(twice.some((i) => i.message === `source id ${said} is used twice`));
  });
});

describe("a beat id longer than 200 characters", () => {
  const ref = (id: string) => ({ id, dur: 1, dir: "x" });
  const read = (id: string) => {
    const film = {
      ...(structuredClone(loadFixture("valid/beat-film").film) as Json),
      beats: [ref(id)],
    };
    return validateFilm({
      film,
      beats: { [id]: { id, triggers: {}, cues: {}, sfx: [], roots: {} } },
    });
  };

  test("is refused in film.json, and its beat is not read", () => {
    const issues = read("s".repeat(NAME_MAX + 1));
    assert.deepEqual(
      issues.filter((i) => i.path !== "" && i.file !== "film.json"),
      [],
    );
    assert.deepEqual(
      issues.filter((i) => i.path === "/beats/0/id").map((i) => [i.rule, i.file, i.message]),
      [["shape", "film.json", "this name is longer than 200 characters: shorten it"]],
    );
  });

  test("of 200 characters is taken", () => {
    assert.ok(read("s".repeat(NAME_MAX)).every((i) => i.path !== "/beats/0/id"));
  });
});
