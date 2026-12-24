/**
 * What the engine's own renders name in their rows: each scene's hash as `testSources` takes it,
 * which is how the drawing-time estimate finds a figure again. And a picture whose hash cannot be
 * settled stops no render: it only leaves the row without a figure. A stand-in draws the frames.
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, describe, test } from "node:test";
import { type BeatFilm, DEFAULT_HYPERFRAMES_VERSION } from "@framevise/spec";
import { openFilms } from "../../src/api/films.ts";
import { createWork, type WorkOptions } from "../../src/api/work.ts";
import { writeRegistry } from "../../src/client/index.ts";
import { testSources } from "../../src/film/look-test.ts";
import { readFilm } from "../../src/film/read.ts";
import { stageGraph } from "../../src/film/stages.ts";
import type { Spawn } from "../../src/jobs/index.ts";
import { openJournal } from "../../src/journal/index.ts";
import { ffmpeg } from "../media/fixtures.ts";
import { SPAWNS } from "./helpers.ts";

const spawn = SPAWNS[0]?.spawn as Spawn;
const tmp = mkdtempSync(join(tmpdir(), "fv-drew-work-"));
after(() => rmSync(tmp, { recursive: true, force: true }));

/** A CLI that draws each frame as the PNG kept beside the composition. */
const FAKE = `
import { copyFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
const args = process.argv.slice(2);
const flag = (name) => args[args.indexOf(name) + 1];
const count = Math.round((Number(flag("--end")) - Number(flag("--start"))) * Number(flag("--fps")));
mkdirSync(flag("--output"), { recursive: true });
for (let k = 1; k <= count; k++) {
  const name = "frame_" + String(k).padStart(6, "0") + ".png";
  copyFileSync(join(args[1], flag("--composition") + ".png"), join(flag("--output"), name));
}
`;

const json = (file: string, value: unknown) => {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(value));
};

const box = { x: 0, y: 0, w: 64, h: 96 };

/** A film of one format and one scene at its beat step, and a render of the scene. */
async function newFilm(id: string) {
  const dir = join(tmp, id);
  json(join(dir, "film.json"), {
    $schema: "film.v0.json",
    specVersion: 0,
    id,
    title: id,
    fps: 25,
    runners: { hyperframes: DEFAULT_HYPERFRAMES_VERSION },
    formats: {
      "9x16": {
        w: 64,
        h: 96,
        safe: { title: box, action: box, captions: box },
        floors: { textPx: 24, labelCapPx: 24 },
      },
    },
    world: { seed: 0, tokens: {}, text: {} },
    beats: [{ id: "b1", dur: 0.2, dir: "beats/b1" }],
    sound: {
      mix: { targetLufs: { film: -16, share: -16, short: -14 }, maxDbtp: -2, bed: false },
    },
  });
  const roots = { "9x16": "beats/b1/9x16.html" };
  json(join(dir, "beats/b1/beat.json"), { id: "b1", triggers: {}, cues: {}, sfx: [], roots });
  writeFileSync(join(dir, roots["9x16"]), "<html></html>");
  await ffmpeg([
    ...["-f", "lavfi", "-i", "color=c=gray:s=64x96", "-frames:v", "1"],
    join(dir, `${roots["9x16"]}.png`),
  ]);
  writeFileSync(join(tmp, `${id}.mjs`), FAKE);
  const journal = openJournal(join(tmp, `${id}.db`));
  const home = join(tmp, `home-${id}`);
  writeRegistry([{ dir, definition: stageGraph() }], home);
  const films = openFilms({
    journal,
    registry: join(home, "films.json"),
    onProjectionError: () => {},
    log: () => {},
  });
  const film = films.byDir(dir);
  for (const stage of film.definition.stages) {
    if (stage.id === "beat") break;
    journal.appendStage(id, stage);
    if (!stage.gate) continue;
    const decision = { verdict: "approve" as const, at: "2026-12-21T10:00:00Z" };
    const gate = { gate_id: `${id}.${stage.gate}`, stage: stage.id };
    journal.appendGate(id, { ...gate, status: "decided", decision });
  }
  /** Renders the scene, and gives the row of its job. */
  const render = async (options: Partial<WorkOptions> = {}) => {
    const work = createWork({
      journal,
      log: () => {},
      hyperframes: { cli: () => [process.execPath, join(tmp, `${id}.mjs`)] },
      headroom: { read: async () => ({ load: 0, freePct: 100 }) },
      totalMemGb: 16,
      freeDiskGb: () => 100,
      ...options,
    });
    try {
      const response = await work.render(film, { film: dir, target: "b1" });
      assert.equal(response.status, "done", JSON.stringify(response));
    } finally {
      await work.close();
    }
    const row = journal.jobs(id).at(-1);
    assert.ok(row);
    return row;
  };
  /** The scene's hash as the early test's judging takes it. */
  const picture = async () => {
    const spec = readFilm(dir).film as BeatFilm;
    const cut = [{ beat: "b1", from: 0, to: 5 }];
    const sources = await testSources(journal, film, spec, "9x16", cut, new Map());
    return sources.scenes[0]?.picture;
  };
  return { dir, render, picture, close: () => journal.close() };
}

describe("the row of a scene's render", () => {
  test("names the scene, the format and the hash testSources gives, grey and painted", async () => {
    const film = await newFilm("hashes");
    try {
      const grey = await film.render();
      const greyPicture = await film.picture();
      assert.deepEqual(grey.drew?.of, { beat: "b1", format: "9x16", picture: greyPicture });
      assert.equal(grey.drew?.frames, 5);

      mkdirSync(join(film.dir, "beats/b1/look"));
      writeFileSync(join(film.dir, "beats/b1/look/look.css"), "body { color: red }");
      const painted = await film.render();
      const paintedPicture = await film.picture();
      assert.notEqual(paintedPicture, greyPicture);
      assert.deepEqual(painted.drew?.of, { beat: "b1", format: "9x16", picture: paintedPicture });
    } finally {
      film.close();
    }
  });

  // The render's listings, in order: as it is asked for, before its job, then for the row's hash.
  const ROW_LISTING = 3;

  test("has no figure, and the render is done, where a file cannot be read", async () => {
    const film = await newFilm("unreadable");
    const locked = join(film.dir, "beats/b1/locked");
    let listings = 0;
    try {
      const row = await film.render({
        // There for the row's hash only, and gone before anything else looks.
        onListed: () => {
          if (++listings === ROW_LISTING - 1) writeFileSync(locked, "x", { mode: 0 });
        },
        spawn: (argv, options) => {
          rmSync(locked, { force: true });
          return spawn(argv, options);
        },
      });
      assert.equal(row.status, "done", row.reason);
      assert.ok(listings >= ROW_LISTING, `${listings}`);
      assert.equal("drew" in row, false);
    } finally {
      film.close();
    }
  });

  test("has no figure, and the render is done, where the files keep moving", async () => {
    const film = await newFilm("moving");
    const extra = join(film.dir, "beats/b1/extra.png");
    let listings = 0;
    let drawing = false;
    const rewrite = () => {
      writeFileSync(`${extra}.new`, `${listings}`);
      renameSync(`${extra}.new`, extra);
    };
    try {
      const row = await film.render({
        // Added after the render's own look, then rewritten under each hash taken for the row.
        onListed: () => {
          listings++;
          if (!drawing && listings >= ROW_LISTING - 1) rewrite();
        },
        spawn: (argv, options) => {
          drawing = true;
          rmSync(extra, { force: true });
          return spawn(argv, options);
        },
      });
      assert.equal(row.status, "done", row.reason);
      assert.equal("drew" in row, false);
    } finally {
      film.close();
    }
  });
});
