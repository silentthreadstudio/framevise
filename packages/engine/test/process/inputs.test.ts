/**
 * What each approval was made from and showed (`APPROVAL_INPUTS`), row by row: nothing changed
 * names nothing, and an input changed or missing is named. A new film on disk, its videos and
 * sources stand-in bytes.
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, test } from "node:test";
import { DEFAULT_HYPERFRAMES_VERSION } from "@framevise/spec";
import { stageGraph } from "../../src/film/stages.ts";
import { openJournal } from "../../src/journal/index.ts";
import { appendAssets } from "../../src/manifest/index.ts";
import { approvalInputs } from "../../src/process/hashes.ts";
import { APPROVAL_INPUTS, changedInputs } from "../../src/process/inputs.ts";

const STAGES = stageGraph().stages;

type Json = Record<string, unknown>;

interface Fixture {
  dir: string;
  inputs(stage: string): Promise<Record<string, string>>;
  write(path: string, text: string): void;
  remove(path: string): void;
  film(change: (film: Json) => void): void;
}

async function withFixture(fn: (f: Fixture) => Promise<void>): Promise<void> {
  const root = mkdtempSync(join(tmpdir(), "fv-inputs-"));
  const dir = join(root, "demo");
  const write = (path: string, text: string) => {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), text);
  };
  const box = { x: 0, y: 0, w: 64, h: 96 };
  const format = {
    w: 64,
    h: 96,
    safe: { title: box, action: box, captions: box },
    floors: { textPx: 24, labelCapPx: 24 },
  };
  write(
    "film.json",
    JSON.stringify({
      $schema: "film.v0.json",
      specVersion: 0,
      id: "demo",
      title: "demo",
      fps: 25,
      runners: { hyperframes: DEFAULT_HYPERFRAMES_VERSION },
      formats: { "9x16": format },
      world: { seed: 0, tokens: { ink: "#101010" }, text: {} },
      sources: [{ id: "screen", kind: "recording", tape: "assets/tape.json" }],
      beats: [{ id: "b1", dur: 0.4, dir: "beats/b1" }],
      sound: {
        music: { asset: "song" },
        mix: { targetLufs: { film: -16, share: -16, short: -14 }, maxDbtp: -2, bed: false },
      },
    }),
  );
  const beat = { id: "b1", triggers: {}, cues: {}, sfx: [], roots: { "9x16": "beats/b1/a.html" } };
  write("beats/b1/beat.json", JSON.stringify(beat));
  write("beats/b1/a.html", "<html></html>");
  for (const path of [
    "idea.md",
    "research/inspiration.md",
    "research/subject.md",
    "research/audience.md",
    "research/measurements/one.md",
    "concepts.md",
    "concept.json",
    "stylesheet.md",
    "styleframes/plan.json",
    "styleframes/hook/9x16.png",
    "assets/tape.json",
    "sound/song.wav",
    "beats/b1/renders/b1-9x16.mp4",
    "film/renders/demo-9x16.mp4",
  ]) {
    write(path, path);
  }
  appendAssets(dir, [
    {
      id: "song",
      kind: "audio",
      files: [{ path: "sound/song.wav", sha256: "0".repeat(64) }],
      tool: "synth",
      capability: "music",
      provider: "user",
      cost: { credits: 0 },
      licence: { id: "own", commercial: "yes" },
      made: { at: "2026-12-21T10:00:00Z" },
    },
  ]);
  const journal = openJournal(join(root, "journal.db"));
  const digests = new Map<string, Promise<string>>();
  try {
    await fn({
      dir,
      inputs: (stage) => approvalInputs(journal, { slug: "demo", dir }, STAGES, stage, digests),
      write,
      remove: (path) => rmSync(join(dir, path), { recursive: true }),
      film: (change) => {
        const film = JSON.parse(readFileSync(join(dir, "film.json"), "utf8")) as Json;
        change(film);
        write("film.json", JSON.stringify(film));
      },
    });
  } finally {
    journal.close();
    rmSync(root, { recursive: true, force: true });
  }
}

/** For each approval: a file of each of its inputs, and the name a change to it goes by. */
const FILES: Record<string, [path: string, named: string][]> = {
  research: [
    ["idea.md", "idea.md"],
    ["research/subject.md", "research/subject.md"],
    ["research/measurements/one.md", "research/measurements/one.md"],
  ],
  concept: [
    ["research/audience.md", "research/audience.md"],
    ["concept.json", "concept.json"],
  ],
  script: [
    ["concept.json", "concept.json"],
    ["assets/tape.json", "assets/tape.json"],
    ["sound/song.wav", "sound/song.wav"],
  ],
  look: [
    ["concept.json", "concept.json"],
    ["stylesheet.md", "stylesheet.md"],
  ],
  styleframes: [
    ["stylesheet.md", "stylesheet.md"],
    ["styleframes/hook/9x16.png", "styleframes/hook/9x16.png"],
  ],
  beat: [
    ["stylesheet.md", "stylesheet.md"],
    ["styleframes/hook/9x16.png", "styleframes/hook/9x16.png"],
    ["beats/b1/renders/b1-9x16.mp4", "beats/b1/renders/b1-9x16.mp4"],
  ],
  film: [
    ["stylesheet.md", "stylesheet.md"],
    ["film/renders/demo-9x16.mp4", "film/renders/demo-9x16.mp4"],
  ],
};

describe("the inputs of each approval", () => {
  test("the table has a row for every approval of a new film, and each row is tried", () => {
    const gated = STAGES.filter((s) => s.gate).map((s) => s.id);
    assert.deepEqual(Object.keys(APPROVAL_INPUTS), gated);
    assert.deepEqual(Object.keys(FILES), gated);
  });

  for (const [stage, files] of Object.entries(FILES)) {
    test(`${stage}: nothing changed names nothing`, async () => {
      await withFixture(async (f) => {
        const recorded = await f.inputs(stage);
        assert.ok(Object.keys(recorded).length > 0);
        assert.deepEqual(changedInputs(recorded, await f.inputs(stage)), []);
      });
    });
    for (const [path, named] of files) {
      test(`${stage}: ${path} changed, missing and put back`, async () => {
        await withFixture(async (f) => {
          const recorded = await f.inputs(stage);
          const before = readFileSync(join(f.dir, path), "utf8");
          f.write(path, `${before} changed`);
          assert.ok(changedInputs(recorded, await f.inputs(stage)).includes(named), "changed");
          f.remove(path);
          assert.ok(changedInputs(recorded, await f.inputs(stage)).includes(named), "missing");
          f.write(path, before);
          assert.deepEqual(changedInputs(recorded, await f.inputs(stage)), [], "put back");
        });
      });
    }
  }

  test("the look's part of film.json is its colours, type and floors", async () => {
    await withFixture(async (f) => {
      for (const stage of ["look", "styleframes", "beat", "film"]) {
        const recorded = await f.inputs(stage);
        f.film((film) => {
          (film.world as { tokens: Json }).tokens.ink = stage;
        });
        assert.ok(
          changedInputs(recorded, await f.inputs(stage)).includes("film.json world.tokens"),
          stage,
        );
      }
      const recorded = await f.inputs("look");
      f.film((film) => {
        const formats = film.formats as { "9x16": { floors: Json } };
        formats["9x16"].floors.textPx = 30;
      });
      assert.deepEqual(changedInputs(recorded, await f.inputs("look")), [
        "film.json formats.9x16.floors",
      ]);
    });
  });

  test("the grey film's source list and music choice are inputs", async () => {
    await withFixture(async (f) => {
      const recorded = await f.inputs("script");
      f.film((film) => {
        (film.sources as Json[]).push({ id: "two", kind: "recording", tape: "assets/tape.json" });
        film.sound = { ...(film.sound as Json), music: undefined };
      });
      const changed = changedInputs(recorded, await f.inputs("script"));
      assert.ok(changed.includes("the source list"), changed.join());
      assert.ok(changed.includes("the music"), changed.join());
    });
  });

  test("moving a cue, trimming a beat and editing a page leave all but the film alone", async () => {
    await withFixture(async (f) => {
      const stages = ["research", "concept", "script", "look", "styleframes", "beat"];
      const recorded = await Promise.all(stages.map((s) => f.inputs(s)));
      const film = await f.inputs("film");
      f.film((spec) => {
        (spec.beats as Json[])[0] = { id: "b1", dur: 0.8, dir: "beats/b1" };
      });
      f.write("beats/b1/a.html", "<html>moved</html>");
      for (const [i, stage] of stages.entries()) {
        const now = await f.inputs(stage);
        assert.deepEqual(changedInputs(recorded[i] as Record<string, string>, now), [], stage);
      }
      const changed = changedInputs(film, await f.inputs("film"));
      assert.ok(changed.includes("beat b1 as drawn in 9x16"), changed.join());
    });
  });

  test("a new still and a file added to a folder are named", async () => {
    await withFixture(async (f) => {
      const recorded = await f.inputs("styleframes");
      f.write("styleframes/turn/9x16.png", "new");
      assert.deepEqual(changedInputs(recorded, await f.inputs("styleframes")), ["styleframes/"]);
    });
  });
});
