/** The `cues/build` route: what it writes into the film folder, and what it refuses. */
import assert from "node:assert/strict";
import {
  linkSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { describe } from "node:test";
import type { Beat, BeatFilm } from "@framevise/spec";
import { connect, type EngineClient, EngineError } from "../../src/client/index.ts";
import { buildCues } from "../../src/cues/index.ts";
import { readFilm } from "../../src/film/index.ts";
import { beat, beatRef, film } from "../cues/film.ts";
import { test } from "../helpers/deadline.ts";
import { type Home, withHome } from "./helpers.ts";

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
    const engine = await connect({ home: h.home });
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
      const engine = await connect({ home: h.home });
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
      const engine = await connect({ home: h.home });
      const done = await engine.cuesBuild({ film: h.film });
      assert.equal(done.marks, 2);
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
        assert.match(said(e), /beats\/b2\/beat\.json\/cues\/n{40}… \(long-name\)/);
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
      const engine = await connect({ home: h.home });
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
