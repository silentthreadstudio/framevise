import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { BeatFilm, Film, validateFilm, WindowedFilm } from "../../src/index.ts";
import { loadFixture } from "../load-fixture.ts";

/** Fails the case, not the type, when a fixture lacks the entry an edit reaches for. */
const at = <T>(x: T | undefined): T => {
  assert.ok(x !== undefined, "the fixture lacks the entry this case edits");
  return x;
};

type Case<F> = [name: string, edit: (film: F) => void, pointer: string];

/** FilmBase fields, checked in both branches. Both fixtures declare 16x9. */
const shared: Case<Film>[] = [
  ["fps 29", (f) => Object.assign(f, { fps: 29 }), "/fps"],
  ['fps "30"', (f) => Object.assign(f, { fps: "30" }), "/fps"],
  [
    "a format keyed __proto__",
    (f) => Object.assign(f, { formats: JSON.parse('{"__proto__": {"w": 1}}') }),
    "/formats/__proto__",
  ],
  ["a format width of 0", (f) => Object.assign(at(f.formats["16x9"]), { w: 0 }), "/formats/16x9/w"],
  [
    "a negative safe title height",
    (f) => Object.assign(at(f.formats["16x9"]).safe.title, { h: -1 }),
    "/formats/16x9/safe/title/h",
  ],
  // Zod reports an unknown key at its parent, naming the key in the message.
  [
    "an unknown format 4x3",
    (f) => Object.assign(f.formats, { "4x3": at(f.formats["16x9"]) }),
    "/formats",
  ],
  [
    "a text language keyed __proto__",
    (f) => Object.assign(f.world, { text: JSON.parse('{"t": {"__proto__": "x"}}') }),
    "/world/text/t/__proto__",
  ],
  [
    "a token key holding / and ~, escaped",
    (f) => Object.assign(f.world, { tokens: { "a/b~c": 5 } }),
    "/world/tokens/a~1b~0c",
  ],
  [
    "an unknown driver kind",
    (f) => Object.assign(at(f.timeline), { driver: { kind: "bogus" } }),
    "/timeline/driver/kind",
  ],
  [
    "a voice aligner step of 0",
    (f) =>
      Object.assign(at(f.timeline), {
        driver: {
          kind: "voice",
          take: "a",
          words: "w.json",
          aligner: { model: "m", stepMs: 0 },
        },
      }),
    "/timeline/driver/aligner/stepMs",
  ],
  [
    "a music meter of 4/0",
    (f) =>
      Object.assign(at(f.timeline), {
        driver: {
          kind: "music",
          track: "t",
          grid: { bpm: 1, offset: 0, meter: [4, 0], downbeats: [], fitError: 0 },
        },
      }),
    "/timeline/driver/grid/meter/1",
  ],
  [
    "a hold that ends before it starts",
    (f) => Object.assign(f.sound, { holds: [{ from: 2, to: 1 }] }),
    "/sound/holds/0",
  ],
  ["an ambience bed", (f) => Object.assign(f.sound.mix, { bed: true }), "/sound/mix/bed"],
  [
    "a two-part HyperFrames version",
    (f) => Object.assign(f.runners, { hyperframes: "1.0" }),
    "/runners/hyperframes",
  ],
  [
    "a two-part version of framevise's own pages",
    (f) => Object.assign(f, { runners: { page: "1.0" } }),
    "/runners/page",
  ],
  [
    "both kinds of page",
    (f) => Object.assign(f, { runners: { hyperframes: "0.10.52", page: "1.0.0" } }),
    "/runners",
  ],
  ["no kind of page", (f) => Object.assign(f, { runners: {} }), "/runners"],
  ["an unknown top-level key", (f) => Object.assign(f, { extra: 1 }), ""],
  ["a missing title", (f) => Reflect.deleteProperty(f, "title"), "/title"],
  [
    "a credit provider keyed __proto__",
    (f) => Object.assign(f, { budget: { credits: JSON.parse('{"__proto__": 1}') } }),
    "/budget/credits/__proto__",
  ],
];

const beatOnly: Case<BeatFilm>[] = [
  ["an absolute beat dir", (f) => Object.assign(at(f.beats[1]), { dir: "/etc" }), "/beats/1/dir"],
  [
    "a device transition of 0 seconds",
    (f) => Object.assign(at(f.beats[0]), { transitionIn: { kind: "device", device: "d", dur: 0 } }),
    "/beats/0/transitionIn/dur",
  ],
  [
    "an unknown transition kind",
    (f) => Object.assign(at(f.beats[0]), { transitionIn: { kind: "wipe" } }),
    "/beats/0/transitionIn/kind",
  ],
  [
    "a negative voice slice start",
    (f) => Object.assign(at(f.beats[0]), { voice: { slice: [-1, 2], at: 0 } }),
    "/beats/0/voice/slice/0",
  ],
  ["no beats", (f) => Object.assign(f, { beats: [] }), "/beats"],
  ["beats as a string", (f) => Object.assign(f, { beats: "b1" }), "/beats"],
  [
    "a beat id that is not a slug",
    (f) => Object.assign(at(f.beats[0]), { id: "B 1" }),
    "/beats/0/id",
  ],
];

const windowedOnly: Case<WindowedFilm>[] = [
  [
    "a window ending at 0",
    (f) => Object.assign(at(f.composition.windows[0]), { to: 0 }),
    "/composition/windows/0/to",
  ],
  ["no windows", (f) => Object.assign(f.composition, { windows: [] }), "/composition/windows"],
  [
    "a root keyed __proto__",
    (f) => Object.assign(f.composition, { roots: JSON.parse('{"__proto__": "x"}') }),
    "/composition/roots/__proto__",
  ],
  [
    "a root climbing out through ..",
    (f) => Object.assign(f.composition.roots, { "16x9": "../x" }),
    "/composition/roots/16x9",
  ],
  ["a null composition", (f) => Object.assign(f, { composition: null }), "/composition"],
  ["an unknown composition key", (f) => Object.assign(f.composition, { extra: 1 }), "/composition"],
];

function check<F>(fixture: string, parse: (raw: unknown) => F, cases: Case<F>[]) {
  for (const [name, edit, pointer] of cases) {
    test(`${fixture}: ${name} is reported at ${JSON.stringify(pointer)}`, () => {
      const input = loadFixture(fixture);
      const film = parse(input.film);
      edit(film);
      assert.equal(Film.safeParse(film).success, false, "Film refuses it too");
      const issues = validateFilm({ ...input, film }).filter((i) => i.file === "film.json");
      assert.ok(
        issues.some((i) => i.rule === "shape" && i.path === pointer),
        JSON.stringify(issues),
      );
      assert.ok(issues.every((i) => i.message.length > 0 && i.message !== "Invalid input"));
    });
  }
}

describe("nested film.json errors land at their JSON Pointer", () => {
  check("valid/beat-film", (raw) => BeatFilm.parse(raw), [...shared, ...beatOnly]);
  check("valid/windowed-film", (raw) => WindowedFilm.parse(raw), [...shared, ...windowedOnly]);
});
