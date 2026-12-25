/** The `cues/build` route: what it writes into the film folder, and what it refuses. */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  existsSync,
  linkSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { describe } from "node:test";
import { type Beat, type BeatFilm, FilmSource } from "@framevise/spec";
import { buildCueFile, cueMisses } from "../../src/api/cues.ts";
import { checkContinuity } from "../../src/checks/continuity.ts";
import { checkReadingTime } from "../../src/checks/reading.ts";
import { checkFreeze, checkMotion } from "../../src/checks/renders.ts";
import { type EngineClient, EngineError } from "../../src/client/index.ts";
import { buildCues, parseWords } from "../../src/cues/index.ts";
import { readFilm } from "../../src/film/index.ts";
import { stageGraph } from "../../src/film/stages.ts";
import { RefusalError } from "../../src/process/index.ts";
import { checkOutputs } from "../../src/process/outputs.ts";
import { beat, beatRef, film } from "../cues/film.ts";
import { MEDIA_TIMEOUT, test } from "../helpers/deadline.ts";
import { within } from "../helpers/limits.ts";
import { type Home, reach, withHome } from "./helpers.ts";

const ROOTS = { "16x9": "a.html", "9x16": "b.html", "1x1": "c.html" };

/** A film of two beats with no source, into `dir`; `b2` overrides the second beat. */
function authored(dir: string, b2: Partial<Beat> = {}, spec?: BeatFilm): void {
  const made =
    spec ??
    film([beatRef("b1", 1), beatRef("b2", 1)], {
      formats: ["16x9"],
      driver: { kind: "authored" },
    });
  writeFileSync(join(dir, "film.json"), JSON.stringify({ ...made, id: "toy" }));
  for (const id of ["b1", "b2"]) {
    mkdirSync(join(dir, "beats", id), { recursive: true });
    const own = { ...beat(id, { cues: { open: { t: 0.5 } } }), roots: ROOTS };
    writeFileSync(
      join(dir, "beats", id, "beat.json"),
      JSON.stringify(id === "b2" ? { ...own, ...b2 } : own),
    );
  }
}

/** The voice source's one word. */
function words(dir: string): void {
  mkdirSync(join(dir, "timeline"), { recursive: true });
  const spoken = [{ id: "w0", text: "hi", start: 0.2, end: 0.4 }];
  writeFileSync(join(dir, "timeline/words.json"), JSON.stringify(spoken));
}

const OLD = "the old table\n";

/** Runs `fn` on a film with an engine, and expects the build refused with cues.json as it was. */
const refused = (
  arrange: (h: Home) => void,
  expected: (e: EngineError) => void,
  cuesBefore: string | null = OLD,
) =>
  withHome(async (h) => {
    if (cuesBefore !== null) writeFileSync(join(h.film, "cues.json"), cuesBefore);
    arrange(h);
    const engine = await reach({ home: h.home });
    await assert.rejects(engine.cuesBuild({ film: h.film }), (e) => {
      assert.ok(e instanceof EngineError, String(e));
      assert.equal(e.body.error, "validation");
      expected(e);
      return true;
    });
    if (cuesBefore !== null) {
      assert.equal(readFileSync(join(h.film, "cues.json"), "utf8"), cuesBefore);
    }
    assert.deepEqual(
      readdirSync(h.film).filter((f) => f.endsWith(".tmp")),
      [],
    );
  });

const said = (e: EngineError) =>
  [e.body.message, ...(e.body.misses ?? []).map((m) => m.message)].join("\n");

async function checked(engine: EngineClient, dir: string, kind: string) {
  let response = await engine.check({ film: dir, kind });
  while (response.status === "pending") {
    response = await engine.check({ film: dir, kind, run: response.run });
  }
  return response.reports.find((r) => r.kind === kind)?.findings ?? [];
}

describe("the cues build route", () => {
  test("writes the table the film's files give, which the checks then judge", () =>
    withHome(async (h) => {
      // A spoken word, a trigger on it and an effect: what each of the three checks judges.
      const sfx = { id: "on", at: { t: 0.2 }, asset: "tick", gainDb: 0, what: "lands" };
      const spec = film([beatRef("b1", 1, { slice: [0, 1], at: 0 }), beatRef("b2", 1)], {
        formats: ["16x9"],
      });
      authored(h.film, { sfx: [{ ...sfx, kind: "action" }] }, spec);
      const own = beat("b1", { triggers: { hi: { mark: "voice:w0.start" } } });
      writeFileSync(join(h.film, "beats/b1/beat.json"), JSON.stringify({ ...own, roots: ROOTS }));
      words(h.film);
      const engine = await reach({ home: h.home });
      for (const kind of ["sync", "cue-range", "onsets"]) {
        const [before] = await checked(engine, h.film, kind);
        assert.match(before?.message ?? "", /no cue table to judge/, kind);
      }
      const done = await engine.cuesBuild({ film: h.film });
      assert.deepEqual(done, { film: "toy", written: "cues.json", marks: 2, cues: 3 });
      const folder = readFilm(h.film);
      const { table } = buildCues({
        film: folder.film as BeatFilm,
        beats: folder.beats,
        words: folder.words,
      });
      assert.equal(
        readFileSync(join(h.film, "cues.json"), "utf8"),
        `${JSON.stringify(table, null, 2)}\n`,
      );
      const range = await checked(engine, h.film, "cue-range");
      assert.deepEqual(
        range.map((f) => f.ok),
        [true],
      );
      for (const kind of ["sync", "onsets"]) {
        for (const f of await checked(engine, h.film, kind)) {
          assert.doesNotMatch(f.message, /cue table/, kind);
        }
      }
    }));

  test("places a voice's words", () =>
    withHome(async (h) => {
      const spec = film([beatRef("b1", 1, { slice: [0, 1], at: 0 }), beatRef("b2", 1)], {
        formats: ["16x9"],
      });
      authored(h.film, {}, spec);
      words(h.film);
      const engine = await reach({ home: h.home });
      const done = await engine.cuesBuild({ film: h.film });
      assert.equal(done.marks, 2);
    }));

  test("names the field a scene takes its part of the voice in, when none plays a word", () =>
    refused(
      (h) => {
        const spec = film([beatRef("b1", 1), beatRef("b2", 1)], { formats: ["16x9"] });
        authored(h.film, { cues: { go: { mark: "voice:w0.start" } } }, spec);
        words(h.film);
      },
      (e) => {
        assert.match(said(e), /no beat's voice slice plays it/);
        assert.match(said(e), /in film\.json, "voice": \{"slice": \[from, to\], "at": 0\}/);
      },
    ));

  /** The shape of the entry that lists a voice, as a refusal gives it. */
  const LISTED = /film\.json "sources": \[\{"id": "voice", "kind": "voice", "take": "<asset id>"/;

  test("refuses a scene's voice slice in a film that lists no voice, at submit too", () =>
    withHome(async (h) => {
      const spec = film([beatRef("b1", 1), beatRef("b2", 1, { slice: [0, 1], at: 0 })], {
        formats: ["16x9"],
        driver: { kind: "authored" },
      });
      authored(h.film, {}, spec);
      const engine = await reach({ home: h.home });
      await assert.rejects(engine.cuesBuild({ film: h.film }), (e) => {
        assert.ok(e instanceof EngineError, String(e));
        assert.match(said(e), /film\.json\/beats\/1\/voice \(no-voice-source\): .*"b2"/);
        assert.match(said(e), LISTED);
        return true;
      });
      assert.equal(existsSync(join(h.film, "cues.json")), false);
      const misses = cueMisses(h.film, { id: "script", allowedJobs: ["hyperframes"] });
      assert.match(misses[0]?.message ?? "", /no-voice-source/);
    }));

  test("says how to list the voice when a cue names a word and no voice is listed", () =>
    refused(
      (h) => authored(h.film, { cues: { go: { mark: "voice:w0.start" } } }),
      (e) => {
        assert.match(said(e), /beat\.json\/cues\/go \(unknown-source\)/);
        assert.match(said(e), LISTED);
      },
    ));

  test("builds a film that lists a voice before slicing it, which no rendering step takes", () =>
    withHome(async (h) => {
      const spec = film([beatRef("b1", 1), beatRef("b2", 1)], { formats: ["16x9"] });
      authored(h.film, {}, spec);
      words(h.film);
      const engine = await reach({ home: h.home });
      await engine.cuesBuild({ film: h.film });
      for (const id of ["script", "build"]) {
        const [miss, ...rest] = cueMisses(h.film, { id, allowedJobs: ["hyperframes", "mix"] });
        assert.deepEqual(rest, []);
        assert.equal(miss?.path, "film.json");
        assert.match(miss?.message ?? "", /lists a voice and no scene plays any of it/);
        assert.match(miss?.message ?? "", /"voice": \{"slice": \[from, to\], "at": 0\}/);
        assert.match(miss?.message ?? "", new RegExp(`framevise mix, then framevise submit ${id}`));
      }
      assert.deepEqual(cueMisses(h.film, { id: "research", allowedJobs: [] }), []);
      const sliced = film([beatRef("b1", 1, { slice: [0, 1], at: 0 }), beatRef("b2", 1)], {
        formats: ["16x9"],
      });
      authored(h.film, {}, sliced);
      await engine.cuesBuild({ film: h.film });
      assert.deepEqual(cueMisses(h.film, { id: "script", allowedJobs: ["hyperframes"] }), []);
    }));

  const WORDS_SHAPE = '[{"id", "text", "start", "end"}] in take seconds, or []';

  test("types the voice's entry as the spec takes it, in the skill, the commands and the refusal", () =>
    withHome(async (h) => {
      const spec = film([beatRef("b1", 1, { slice: [0, 1], at: 0 }), beatRef("b2", 1)], {
        formats: ["16x9"],
        driver: { kind: "authored" },
      });
      authored(h.film, {}, spec);
      const [refusal] = cueMisses(h.film, { id: "script", allowedJobs: ["hyperframes"] });
      const root = join(import.meta.dirname, "../../../..");
      const page = (path: string) => readFileSync(join(root, path), "utf8");
      for (const [where, text] of [
        ["the skill", page("skills/fv-beat-plan/references/sound-files.md")],
        ["the commands", page("skills/fv-directing/references/commands.md")],
        ["the refusal", refusal?.message ?? ""],
      ] as const) {
        const flat = text.replace(/\s+/g, " ");
        const typed = /"sources": (\[\{.*?\}\}\])/.exec(flat)?.[1];
        assert.ok(typed, `${where} types no entry`);
        const [entry] = JSON.parse(typed.replace("<asset id>", "take"));
        assert.equal(FilmSource.safeParse(entry).success, true, where);
        const example = /\[\{"id": "w0".*?\}\]/.exec(flat)?.[0];
        if (where !== "the refusal") assert.equal(parseWords(JSON.parse(example ?? "")).length, 1);
        else assert.ok(flat.includes(WORDS_SHAPE), "the refusal types no words file");
      }
    }));

  test("names the file and field of a cue that does not resolve, and keeps the old table", () =>
    refused(
      (h) => authored(h.film, { cues: { late: { mark: "beat:b1.cue:gone" } } }),
      (e) => assert.match(said(e), /beats\/b2\/beat\.json\/cues\/late \(unknown-mark\)/),
    ));

  test("refuses what only the resolver finds, saying to run it again", () =>
    refused(
      (h) => authored(h.film, { cues: { loop: { mark: "beat:b2.cue:loop" } } }),
      (e) => {
        assert.match(said(e), /beats\/b2\/beat\.json\/cues\/loop \(mark-cycle\)/);
        assert.match(e.body.message ?? "", /run framevise cues build again/);
      },
    ));

  test("refuses a chain of cues too long to follow, naming the file and the cue", () => {
    const cues = Object.fromEntries(
      Array.from({ length: 20_000 }, (_, i) => [
        `c${i}`,
        i < 19_999 ? { mark: `beat:b2.cue:c${i + 1}` } : { t: 0 },
      ]),
    );
    return refused(
      (h) => authored(h.film, { cues }),
      (e) => assert.match(said(e), /beats\/b2\/beat\.json\/cues\/c\d+ \(long-chain\)/),
    );
  });

  test("names the beat file that exists when a beat's dir is its own", () =>
    refused(
      (h) => {
        const spec = film([beatRef("b1", 1), beatRef("b2", 1)], {
          formats: ["16x9"],
          driver: { kind: "authored" },
        });
        spec.beats[1] = { id: "b2", dur: 1, dir: "scenes/open/" };
        authored(h.film, {}, spec);
        mkdirSync(join(h.film, "scenes/open"), { recursive: true });
        const own = { ...beat("b2", { cues: { late: { mark: "beat:b1.cue:gone" } } }) };
        writeFileSync(
          join(h.film, "scenes/open/beat.json"),
          JSON.stringify({ ...own, roots: ROOTS }),
        );
      },
      (e) => {
        assert.match(said(e), /scenes\/open\/beat\.json\/cues\/late \(unknown-mark\)/);
        assert.doesNotMatch(said(e), /beats\/b2/);
      },
    ));

  test("refuses a name too long to repeat before the film is validated", () =>
    refused(
      (h) => authored(h.film, { cues: { ["n".repeat(100_000)]: [{ t: 0 }, { t: 0 }] } }),
      (e) => {
        assert.match(said(e), /beats\/b2\/beat\.json\/cues\/n{24}…n{15} \(long-name\)/);
        assert.ok(said(e).length < 1000, `${said(e).length} characters`);
      },
    ));

  test("tells a film that is one composition that it has no beats", () =>
    refused(
      (h) => {
        authored(h.film);
        const { beats: _, ...rest } = film([beatRef("b1", 1)], { driver: { kind: "authored" } });
        const composition = { roots: ROOTS, windows: [{ id: "w", from: 0, to: 1 }] };
        writeFileSync(
          join(h.film, "film.json"),
          JSON.stringify({ ...rest, id: "toy", composition }),
        );
      },
      (e) => assert.match(said(e), /one composition, so it has no beats to build cues from/),
    ));

  test("refuses beat files too large to read", () =>
    refused(
      (h) => {
        authored(h.film);
        const path = join(h.film, "beats/b2/beat.json");
        writeFileSync(path, readFileSync(path, "utf8") + " ".repeat(5 * 2 ** 20));
      },
      (e) => assert.match(said(e), /beats\/b2\/beat\.json.*more than 4 MiB/),
    ));

  test("refuses a link at cues.json and leaves what it leads to", () =>
    refused(
      (h) => {
        authored(h.film);
        writeFileSync(join(h.root, "outside.json"), OLD);
        symlinkSync(join(h.root, "outside.json"), join(h.film, "cues.json"));
      },
      (e) => assert.match(said(e), /cues\.json is a link/),
      null,
    ));

  test("writes a new file over the old one, so another name of it is not written", () =>
    withHome(async (h) => {
      authored(h.film);
      writeFileSync(join(h.root, "outside.json"), OLD);
      linkSync(join(h.root, "outside.json"), join(h.film, "cues.json"));
      const engine = await reach({ home: h.home });
      await engine.cuesBuild({ film: h.film });
      assert.equal(readFileSync(join(h.root, "outside.json"), "utf8"), OLD);
      assert.match(readFileSync(join(h.film, "cues.json"), "utf8"), /"fps": 30/);
    }));

  test("says so when cues.json cannot be written", () =>
    refused(
      (h) => {
        authored(h.film);
        mkdirSync(join(h.film, "cues.json"));
      },
      (e) => {
        assert.match(said(e), /cues\.json cannot be written \(EISDIR\)/);
      },
      null,
    ));
});

/** The `window.TIMES` a scene's `times.js` sets. */
function timesOf(dir: string, beatDir = "beats/b2") {
  const window: { TIMES?: Record<string, unknown> } = {};
  new Function("window", readFileSync(join(dir, beatDir, "times.js"), "utf8"))(window);
  return window.TIMES;
}

/** b2 with a cue a format moves, a list, a trigger on a cue of b1, an effect and a text. */
const TIMED: Partial<Beat> = {
  triggers: { from: { mark: "beat:b1.cue:open", offset: 0.75 } },
  cues: { open: { t: 0.5, formats: { "9x16": { t: 0.7 } } }, ticks: [{ t: 0.1 }, { t: 0.2 }] },
  sfx: [{ id: "on", at: { t: 0.2 }, asset: "tick", gainDb: 0, what: "lands", kind: "action" }],
  text: [{ id: "title", on: { mark: "beat:b2.cue:open" }, off: { t: 0.9 } }],
};

const twoFormats = () =>
  film([beatRef("b1", 1), beatRef("b2", 1)], {
    formats: ["16x9", "9x16"],
    driver: { kind: "authored" },
  });

/** `authored` with the text `TIMED` shows. */
function timed(dir: string, b2: Partial<Beat> = TIMED): void {
  const spec = twoFormats();
  spec.world.text = { title: { en: "Hi" } };
  authored(dir, b2, spec);
}

describe("a scene's times.js", () => {
  test("holds its times in its own seconds, per format, and says who writes it", () =>
    withHome(async (h) => {
      timed(h.film);
      const engine = await reach({ home: h.home });
      await engine.cuesBuild({ film: h.film });
      const text = readFileSync(join(h.film, "beats/b2/times.js"), "utf8");
      assert.match(text.split("\n")[0] ?? "", /Written by `framevise cues build`/);
      const wide = {
        dur: 1,
        triggers: { from: 0.266666 },
        cues: { open: 0.5, ticks: [0.1, 0.2] },
        sfx: { on: 0.2 },
        text: { title: [{ on: 0.5, off: 0.9 }] },
      };
      const times = timesOf(h.film) as Record<string, typeof wide>;
      assert.deepEqual(times["16x9"]?.cues, wide.cues);
      assert.deepEqual(times["16x9"]?.sfx, wide.sfx);
      assert.deepEqual(times["16x9"]?.text, wide.text);
      // b1's cue at 0.5 s of the film, 0.75 s on, in a scene that starts at 1 s.
      assert.equal(times["16x9"]?.triggers.from, 0.266666);
      assert.equal(times["9x16"]?.cues.open, 0.7);
      assert.deepEqual(times["9x16"]?.text.title, [{ on: 0.7, off: 0.9 }]);
      assert.deepEqual(timesOf(h.film, "beats/b1"), {
        "16x9": { dur: 1, triggers: {}, cues: { open: 0.5 }, sfx: {}, text: {} },
        "9x16": { dur: 1, triggers: {}, cues: { open: 0.5 }, sfx: {}, text: {} },
      });
    }));

  test("builds a long list of showings and cues in little more than the film takes to read", () =>
    withHome(async (h) => {
      const spec = twoFormats();
      spec.world.text = { title: { en: "Hi" } };
      const showing = { id: "title", on: { t: 0 }, off: { t: 1 } };
      authored(
        h.film,
        {
          cues: { ticks: Array.from({ length: 10_000 }, () => ({ t: 0 })) },
          text: Array.from({ length: 40_000 }, () => showing),
        },
        spec,
      );
      const time = (run: () => unknown) => {
        const began = performance.now();
        run();
        return performance.now() - began;
      };
      // In turn, so a busy moment falls on both; the fastest of five: it only ever adds time.
      const taken = [0, 1, 2, 3, 4].map(() => ({
        read: time(() => readFilm(h.film)),
        built: time(() => buildCueFile(h.film)),
      }));
      const read = Math.min(...taken.map((t) => t.read));
      const built = Math.min(...taken.map((t) => t.built));
      // Reading grows with the film, as building does. Copying the lists took tens of readings.
      assert.ok(built < 12 * read, `${built} ms to build, ${read} ms to read`);
    }));

  test("is left alone while its bytes stay, so its scene is not drawn again", () =>
    withHome(async (h) => {
      timed(h.film);
      const engine = await reach({ home: h.home });
      await engine.cuesBuild({ film: h.film });
      const path = join(h.film, "beats/b1/times.js");
      const before = statSync(path, { bigint: true });
      await engine.cuesBuild({ film: h.film });
      const after = statSync(path, { bigint: true });
      assert.deepEqual([after.ino, after.mtimeNs], [before.ino, before.mtimeNs]);
    }));

  test("is not written, nor cues.json, when a text follows a mark that is not there", () =>
    refused(
      (h) =>
        timed(h.film, {
          text: [{ id: "title", on: { mark: "beat:b2.cue:gone" }, off: { t: 0.9 } }],
        }),
      (e) => assert.match(said(e), /beats\/b2\/beat\.json\/text\/0\/on \(unknown-mark\)/),
    ));

  test("is refused where it is a link", () =>
    refused(
      (h) => {
        authored(h.film);
        writeFileSync(join(h.root, "outside.js"), OLD);
        symlinkSync(join(h.root, "outside.js"), join(h.film, "beats/b1/times.js"));
      },
      (e) => assert.match(said(e), /beats\/b1\/times\.js is a link/),
      null,
    ));
});

describe("a submit's times.js", () => {
  const stage = { id: "beat", allowedJobs: ["hyperframes"] };

  test("misses a scene with times and none, and a stale one, naming the command", () =>
    withHome(async (h) => {
      timed(h.film);
      const absent = cueMisses(h.film, stage);
      assert.deepEqual(
        absent.map((m) => m.path),
        ["beats/b1/times.js", "beats/b2/times.js"],
      );
      assert.match(absent[0]?.message ?? "", /is missing: run framevise cues build/);
      const engine = await reach({ home: h.home });
      await engine.cuesBuild({ film: h.film });
      assert.deepEqual(cueMisses(h.film, stage), []);
      timed(h.film, { ...TIMED, cues: { open: { t: 0.6 } } });
      const stale = cueMisses(h.film, stage);
      assert.deepEqual(
        stale.map((m) => m.path),
        ["beats/b2/times.js"],
      );
      assert.match(
        stale[0]?.message ?? "",
        /run framevise cues build, then framevise render b2, then framevise submit beat/,
      );
    }));

  test("names the steps in the order to run them, each scene's own render among them", () =>
    withHome(async (h) => {
      timed(h.film);
      const all = { id: "assemble", allowedJobs: ["hyperframes", "mix", "assemble"] };
      assert.equal(
        cueMisses(h.film, all)[1]?.message,
        "beats/b2/times.js is missing: run framevise cues build, then framevise render b2, " +
          "then framevise mix, then framevise assemble, then framevise submit assemble",
      );
    }));

  test("names the beat step's own assemble, and mix when the film has sound", () =>
    withHome(async (h) => {
      const jobs = ["hyperframes", "mix", "assemble"];
      const said = (id: string) => cueMisses(h.film, { id, allowedJobs: jobs })[1]?.message ?? "";
      timed(h.film, { ...TIMED, sfx: [] });
      assert.match(said("beat"), /render b2, then framevise assemble --beat b2, then/);
      timed(h.film);
      assert.match(said("assemble"), /render b2, then framevise mix, then framevise assemble, /);
      assert.match(said("beat"), /mix --beat b2, then framevise assemble --beat b2, then/);
    }));

  test("names no command the step refuses", () =>
    withHome(async (h) => {
      timed(h.film);
      const said = (id: string) =>
        cueMisses(h.film, { id, allowedJobs: ["hyperframes"] })[0]?.message;
      assert.equal(
        said("build"),
        "beats/b1/times.js is missing: run framevise cues build, then framevise render b1, " +
          "then framevise submit build",
      );
      // The stills step draws its stills again, not a scene's whole frames.
      assert.match(said("styleframes") ?? "", /then framevise render styleframes, then/);
    }));

  test("asks none of a scene with no time, nor of a step that draws nothing", () =>
    withHome(async (h) => {
      authored(h.film, { cues: {} });
      const own = { ...beat("b1", {}), roots: ROOTS };
      writeFileSync(join(h.film, "beats/b1/beat.json"), JSON.stringify(own));
      assert.deepEqual(cueMisses(h.film, stage), []);
      timed(h.film);
      assert.deepEqual(cueMisses(h.film, { id: "research", allowedJobs: [] }), []);
    }));

  const paths = (dir: string) => cueMisses(dir, stage).map((m) => m.path);
  const BOTH = ["beats/b1/times.js", "beats/b2/times.js"];
  const at = (h: Home) => join(h.film, "beats/b1/times.js");

  /** What can lie at a scene's times.js and not be read as the film's own file. */
  const blocked: Record<string, (h: Home) => void> = {
    "a link inside the film": (h) => {
      writeFileSync(join(h.film, "old.js"), "old");
      symlinkSync("../../old.js", at(h));
    },
    "a link outside the film": (h) => {
      writeFileSync(join(h.root, "old.js"), "old");
      symlinkSync(join(h.root, "old.js"), at(h));
    },
    "a link that leads nowhere": (h) => symlinkSync("gone.js", at(h)),
    "a hard link": (h) => {
      writeFileSync(join(h.root, "old.js"), "old");
      linkSync(join(h.root, "old.js"), at(h));
    },
    "an unreadable file": (h) => writeFileSync(at(h), "old", { mode: 0 }),
  };
  for (const [what, put] of Object.entries(blocked)) {
    test(`misses ${what}, and the stale scene beside it`, () =>
      withHome(async (h) => {
        timed(h.film);
        buildCueFile(h.film);
        rmSync(at(h));
        put(h);
        writeFileSync(join(h.film, "beats/b2/times.js"), "window.TIMES = {};\n");
        assert.deepEqual(paths(h.film), BOTH);
        assert.match(
          cueMisses(h.film, stage)[0]?.message ?? "",
          /remove beats\/b1\/times\.js, then run framevise cues build/,
        );
      }));
  }

  test("misses a folder in its place, saying to remove it", () =>
    withHome(async (h) => {
      authored(h.film, { cues: {} });
      buildCueFile(h.film);
      rmSync(at(h));
      mkdirSync(at(h));
      const [miss] = cueMisses(h.film, stage);
      assert.match(miss?.message ?? "", /is a folder, not a file: remove it, then run framevise/);
    }));

  test("misses a scene folder that is itself a link", () =>
    withHome(async (h) => {
      timed(h.film);
      buildCueFile(h.film);
      renameSync(join(h.film, "beats/b1"), join(h.film, "kept-b1"));
      symlinkSync("../kept-b1", join(h.film, "beats/b1"));
      assert.deepEqual(paths(h.film), ["beats/b1/times.js"]);
    }));

  for (const dir of ["beats/b1", "beats/B1"]) {
    test(`names two scenes that share a folder as ${dir}, which cues build refuses`, (t) =>
      withHome(async (h) => {
        const spec = twoFormats();
        spec.beats[1] = { id: "b2", dur: 2, dir };
        authored(h.film, {}, spec);
        // A disk that tells the cases apart has two folders here.
        if (!existsSync(join(h.film, dir))) return t.skip("this disk tells the cases apart");
        const shared = /the scenes "b1" and "b2" both use this folder/;
        assert.match(cueMisses(h.film, stage)[0]?.message ?? "", shared);
        assert.throws(
          () => buildCueFile(h.film),
          (e) => e instanceof RefusalError && shared.test(e.body.misses?.[0]?.message ?? ""),
        );
      }));
  }

  test("leaves a times.js it did not write, and every other file, as they are", () =>
    withHome(async (h) => {
      authored(h.film, {}, twoFormats());
      // The second scene's: the first must not be written before this one is refused.
      const own = "window.MY_TIMES = [1, 2];\n";
      writeFileSync(join(h.film, "beats/b2/times.js"), own);
      assert.throws(
        () => buildCueFile(h.film),
        (e) => {
          assert.ok(e instanceof RefusalError);
          const [miss, ...rest] = e.body.misses ?? [];
          assert.deepEqual(rest, []);
          assert.equal(miss?.path, "beats/b2/times.js");
          assert.match(miss?.message ?? "", /did not write.*give yours another name/);
          return true;
        },
      );
      assert.equal(readFileSync(join(h.film, "beats/b2/times.js"), "utf8"), own);
      assert.equal(existsSync(join(h.film, "beats/b1/times.js")), false);
      assert.equal(existsSync(join(h.film, "cues.json")), false);
    }));

  test("names a cue that resolves to nothing", () =>
    withHome(async (h) => {
      authored(h.film, { cues: { late: { mark: "beat:b1.cue:gone" } } });
      const [miss] = cueMisses(h.film, stage);
      assert.match(miss?.message ?? "", /cues\/late \(unknown-mark\).*run framevise cues build/);
    }));
});

/** A box of an example page: its class and the style the page and `move.js` give it. */
type Box = { kind: string; style: Record<string, string> };

const STAND_IN = { w: 270, h: 480, scale: 4 };
/** The grey levels of the example's look.css: the ground, a box, its border and the gas. */
const GREY = { ground: 23, box: 62, line: 145, gas: 170 };

/** One scene's frames as its `move.js` places the boxes, each drawn flat at a quarter size. */
function sceneFrames(dir: string, beatDir: string, frames: number, fps: number): Buffer[] {
  const read = (file: string) => readFileSync(join(dir, beatDir, file), "utf8");
  const boxes = new Map<string, Box>();
  const page = read("9x16.html");
  const tags = page.matchAll(/<div id="(\w+)" [^>]*?class="(\w+)"\s+style="([^"]*)"/g);
  for (const [, id = "", kind = "", css = ""] of tags) {
    const style = Object.fromEntries(css.split(";").map((d) => d.split(":").map((v) => v.trim())));
    boxes.set(id, { kind, style });
  }
  let seek: (e: { detail: { time: number } }) => void = () => {};
  const window = {
    addEventListener: (_: string, listener: typeof seek) => {
      seek = listener;
    },
  };
  const document = {
    getElementById: (id: string) =>
      id === "root"
        ? { dataset: { format: "9x16" } }
        : (boxes.get(id) ?? (page.includes(`id="${id}"`) ? { style: {} } : null)),
  };
  new Function("window", read("times.js"))(window);
  new Function("window", "document", read("move.js"))(window, document);
  return Array.from({ length: frames }, (_, n) => {
    seek({ detail: { time: n / fps } });
    return draw([...boxes.values()]);
  });
}

/** The boxes on the ground. Words are left out, which only makes the picture stiller. */
function draw(boxes: readonly Box[]): Buffer {
  const picture = Buffer.alloc(STAND_IN.w * STAND_IN.h, GREY.ground);
  /** Paints where `cover` says how much of a pixel is in the shape, which lies in the bounds. */
  const paint = (
    level: number,
    [l, t, r, b]: readonly [number, number, number, number],
    cover: (x: number, y: number) => number,
  ) => {
    // Only the pixels the shape reaches: a film's frames of whole pictures cost seconds.
    for (let y = Math.max(0, Math.floor(t)); y < Math.min(STAND_IN.h, Math.ceil(b)); y += 1) {
      for (let x = Math.max(0, Math.floor(l)); x < Math.min(STAND_IN.w, Math.ceil(r)); x += 1) {
        const part = Math.min(1, Math.max(0, cover(x, y)));
        const at = y * STAND_IN.w + x;
        if (part > 0) picture[at] = Math.round((picture[at] ?? 0) * (1 - part) + level * part);
      }
    }
  };
  const overlap = (from: number, to: number, at: number) =>
    Math.max(0, Math.min(to, at + 1) - Math.max(from, at));
  const rect = (level: number, l: number, t: number, w: number, h: number) =>
    paint(level, [l, t, l + w, t + h], (x, y) => overlap(l, l + w, x) * overlap(t, t + h, y));
  for (const { kind, style } of boxes) {
    if (kind === "words" || String(style.opacity) === "0") continue;
    const px = (name: string) => Number.parseFloat(style[name] ?? "0") / STAND_IN.scale;
    const moved = /^(?:translateY\((-?[\d.e-]+)px\))? ?(?:scale\(([\d.]+)\))?$/.exec(
      style.transform ?? "",
    );
    assert.ok(moved, `the stand-in cannot draw "${style.transform}"`);
    const [w, h] = [px("width"), px("height")].map((v) => v * Number(moved[2] ?? 1));
    assert.ok(w !== undefined && h !== undefined);
    const l = px("left") + (px("width") - w) / 2;
    const top = px("top") + (px("height") - h) / 2 + Number(moved[1] ?? 0) / STAND_IN.scale;
    const line = 6 / STAND_IN.scale;
    if (kind === "gas") {
      const [cx, cy, r] = [l + w / 2, top + h / 2, w / 2];
      // The soft edge reaches under a pixel past the circle.
      const round = [cx - r - 1, cy - r - 1, cx + r + 1, cy + r + 1] as const;
      paint(GREY.gas, round, (x, y) => r + 0.5 - Math.hypot(x + 0.5 - cx, y + 0.5 - cy));
    } else if (kind === "box") {
      rect(GREY.line, l, top, w, h);
      rect(GREY.box, l + line, top + line, w - 2 * line, h - 2 * line);
    } else {
      rect(GREY.line, l, top, line, h);
      rect(GREY.line, l + w - line, top, line, h);
      rect(GREY.line, l, top + h - line, w, line);
    }
  }
  return picture;
}

/** The film's stand-in video, from each scene's page, `move.js` and `times.js`. */
function standIn(dir: string): string {
  const { film } = readFilm(dir) as { film: BeatFilm };
  const frames = film.beats.flatMap((b) => sceneFrames(dir, b.dir, b.dur * film.fps, film.fps));
  const out = join(dir, "stand-in.mp4");
  const size = `${STAND_IN.w}x${STAND_IN.h}`;
  const input = ["-f", "rawvideo", "-pix_fmt", "gray", "-s", size, "-r", String(film.fps)];
  // Lossless all the same, on one thread at the least work: a busy Mac has no core to spare.
  const fast = ["-c:v", "libx264", "-preset", "ultrafast", "-threads", "1", "-qp", "0"];
  const made = spawnSync(
    "ffmpeg",
    ["-v", "error", ...input, "-i", "-", ...fast, "-pix_fmt", "yuv420p", out],
    // All the test has left: a shorter limit of its own is what a loaded Mac met.
    { input: Buffer.concat(frames), timeout: within(MEDIA_TIMEOUT), killSignal: "SIGKILL" },
  );
  assert.equal(made.status, 0, `ffmpeg: ${made.error?.message ?? ""} ${made.stderr}`);
  return out;
}

/** The files of the script skill's example, by path: each `## \`path\`` heading and its block. */
function example(): [string, string][] {
  const at = join(import.meta.dirname, "../../../../skills/fv-beat-plan/references/example.md");
  const blocks = readFileSync(at, "utf8").matchAll(/^## (`.+`)\n\n```\w+\n([\s\S]*?)^```$/gm);
  return [...blocks].flatMap(([, paths = "", text = ""]) =>
    [...paths.matchAll(/`([^`]+)`/g)].map(([, path = ""]): [string, string] => [path, text]),
  );
}

describe("the script skill's canvas scene", () => {
  test("moves with its cue, and draws no grain before it leaves", () => {
    const skill = join(import.meta.dirname, "../../../../skills/fv-beat-plan");
    const at = join(skill, "references/many-parts.md");
    const [, move = ""] = /^```js\n([\s\S]*?)^```$/m.exec(readFileSync(at, "utf8")) ?? [];
    type Grain = { x: number; y: number } | null;
    const at5000 = `return (t) => Array.from({ length: GRAINS }, (_, i) => place(i, t));`;
    const scene = (fall: number): ((t: number) => Grain[]) =>
      new Function("T", `${move}\n${at5000}`)({ cues: { fall } });
    assert.ok(scene(1)(0.9).every((g) => g === null));
    assert.deepEqual(scene(1)(2.5), scene(0)(1.5));
    // Below the words, and on the table.
    const landed = scene(0)(3).filter((g) => g !== null);
    assert.equal(landed.length, 5000);
    for (const g of [...landed, ...scene(0)(1).filter((g) => g !== null)]) {
      assert.ok(g.y >= 620 && g.y <= 1324, `${g.y}`);
    }
  });
});

describe("the script skill's example", () => {
  test("paints a box's stand-in name from its look, never as a word of the film", () => {
    const files = new Map(example());
    const film = JSON.parse(files.get("film.json") ?? "") as BeatFilm;
    const words = Object.values(film.world.text).map((w) => w.en);
    assert.ok(!words.includes("dough"));
    for (const id of ["hook", "answer"]) {
      const body = /<body>([\s\S]*)<\/body>/.exec(files.get(`beats/${id}/9x16.html`) ?? "")?.[1];
      const shown = (body ?? "").replace(/<[^>]*>/g, "\n").split("\n");
      for (const line of shown.map((l) => l.trim()).filter(Boolean)) {
        assert.ok(words.includes(line), `${id}: ${line}`);
      }
      assert.match(files.get(`beats/${id}/look/look.css`) ?? "", /#dough::after/);
    }
  });

  test("is a film the spec, the step's submit and the checks take whole", () =>
    withHome(async (h) => {
      const files = example();
      assert.equal(files.length, 12);
      for (const [path, text] of files) {
        mkdirSync(dirname(join(h.film, path)), { recursive: true });
        writeFileSync(join(h.film, path), text);
      }
      writeFileSync(join(h.film, "idea.md"), "why bread rises");
      const script = stageGraph().stages.find((s) => s.id === "script");
      assert.ok(script);
      assert.deepEqual(
        cueMisses(h.film, script).map((m) => m.path),
        ["beats/hook/times.js", "beats/answer/times.js"],
      );
      const engine = await reach({ home: h.home });
      await engine.cuesBuild({ film: h.film });
      assert.deepEqual(cueMisses(h.film, script), []);
      assert.deepEqual(checkOutputs(h.film, script), []);
      const folder = readFilm(h.film);
      // What `check all` asks of the pictures from the beat step on, on stand-in pictures.
      const files9x16 = { files: { "9x16": standIn(h.film) }, film: folder.film };
      for (const report of [
        checkContinuity(folder),
        checkReadingTime(folder),
        await checkMotion(files9x16),
        await checkFreeze(files9x16),
      ]) {
        assert.deepEqual(
          report.findings.filter((f) => f.ok !== true),
          [],
          report.kind,
        );
      }
    }));
});
