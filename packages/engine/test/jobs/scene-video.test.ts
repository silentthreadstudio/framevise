/**
 * What the render of a scene leaves, by the kind of page its film pins, and a film of framevise's
 * own pages joined from the videos kept of its scenes. Nothing makes such a video here: ffmpeg does.
 */
import assert from "node:assert/strict";
import { mkdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { after, before, describe } from "node:test";
import type { BeatFilm, Film as FilmSpec } from "@framevise/spec";
import { type Film, openFilms } from "../../src/api/films.ts";
import { drawnPictures } from "../../src/api/process.ts";
import { createWork, type Work } from "../../src/api/work.ts";
import { writeRegistry } from "../../src/client/index.ts";
import {
  drawnPart,
  engineWritten,
  framesStamp,
  framesStand,
  keptFrames,
  parts,
  pictureHash,
} from "../../src/film/picture.ts";
import { readFilm } from "../../src/film/read.ts";
import { stageGraph } from "../../src/film/stages.ts";
import { renderOf } from "../../src/jobs/scene-video.ts";
import { type Journal, openJournal } from "../../src/journal/index.ts";
import { joins, probe } from "../../src/media/measure.ts";
import { RefusalError } from "../../src/process/index.ts";
import { test } from "../helpers/deadline.ts";
import { settled } from "../helpers/spawning.ts";
import { beatFilm, scratch, smallFormat, video } from "../media/fixtures.ts";

const tmp = scratch("fv-scene-video-");
const SLUG = "own";
const dir = join(tmp.dir, SLUG);
const write = (path: string, value: string | object) => {
  mkdirSync(dirname(join(dir, path)), { recursive: true });
  writeFileSync(join(dir, path), typeof value === "string" ? value : JSON.stringify(value));
};

let journal: Journal;
let film: Film;
let work: Work;

before(() => {
  const { timeline: _, ...silent } = beatFilm(
    { open: 1, turn: 0.5 },
    { "16x9": smallFormat(64, 36) },
  );
  const spec: FilmSpec = {
    ...silent,
    id: SLUG,
    runners: { page: "1.0.0" },
  };
  write("film.json", spec);
  for (const id of ["open", "turn"]) {
    const roots = { "16x9": `beats/${id}/index.html` };
    write(`beats/${id}/beat.json`, { id, triggers: {}, cues: {}, sfx: [], roots });
    write(`beats/${id}/index.html`, "<p>a page</p>");
  }
  journal = openJournal(join(tmp.dir, "journal.db"));
  const registry = join(tmp.dir, "home");
  writeRegistry([{ dir, definition: stageGraph() }], registry);
  film = openFilms({
    journal,
    registry: join(registry, "films.json"),
    onProjectionError: () => {},
    log: () => {},
  }).byDir(dir);
  for (const stage of film.definition.stages) {
    if (stage.id === "beat") break;
    journal.appendStage(SLUG, stage);
    if (!stage.gate) continue;
    const decision = { verdict: "approve" as const, at: "2026-12-21T10:00:00Z" };
    const gate = { gate_id: `${SLUG}.${stage.gate}`, stage: stage.id };
    journal.appendGate(SLUG, { ...gate, status: "decided", decision });
  }
  work = createWork({
    journal,
    log: () => {},
    headroom: { read: async () => ({ load: 0, freePct: 100 }) },
    totalMemGb: 16,
    freeDiskGb: () => 100,
  });
});
after(async () => {
  await work?.close();
  journal?.close();
  tmp.cleanup();
});

const written = () => engineWritten(journal, film, new Set());

/** The scene `id` of the film as it is now, with its page. */
function sceneOf(id: string) {
  const spec = readFilm(dir).film as BeatFilm;
  const part = parts(spec).find((p) => p.id === id);
  assert.ok(part);
  return { spec, part: drawnPart(dir, spec, part) };
}

/** Keeps `frames` frames of `color` as the render of the scene `id`, stamped as one of today. */
async function keep(id: string, color: string, frames: number) {
  const { spec, part } = sceneOf(id);
  const render = renderOf({ dir, film: spec }, part, "16x9");
  assert.ok("video" in render);
  mkdirSync(dirname(render.video), { recursive: true });
  await video(render.video, { w: 64, h: 36, fps: 30, frames, color });
  const { hash } = await pictureHash(dir, spec, part, "16x9", written(), new Map(), undefined);
  writeFileSync(join(dir, framesStamp(id, "16x9")), hash);
  return render.video;
}

const stands = async (id: string) => {
  const { spec, part } = sceneOf(id);
  return framesStand(await keptFrames(dir, spec, part, "16x9", written(), new Map()));
};

describe("what the render of a scene leaves", () => {
  test("is a folder of pictures from HyperFrames, and one video of framevise's own page", () => {
    const { spec } = sceneOf("open");
    const part = { id: "open", first: 7 };
    const folder = join(realpathSync(dir), ".fv/frames/open/16x9.noindex");
    const hyperframes = { ...spec, runners: { hyperframes: "0.10.52" } };
    assert.deepEqual(renderOf({ dir, film: hyperframes }, part, "16x9"), {
      frames: folder,
      start: 7,
    });
    assert.deepEqual(renderOf({ dir, film: spec }, part, "16x9"), {
      video: join(folder, "scene.mp4"),
    });
  });

  test("is known by the record of the job that rendered it, of either kind and no other", () => {
    const jobs = ["hyperframes", "page-film", "polish"].map((kind) => ({
      ...{ id: kind, film: SLUG, kind, status: "done" },
      drew: { frames: 30, ms: 9, of: { beat: "open", format: "16x9", picture: `by ${kind}` } },
    })) as unknown as Parameters<typeof drawnPictures>[0];
    const pictures = jobs.map((job) => drawnPictures([job]).get("open 16x9"));
    assert.deepEqual(pictures, ["by hyperframes", "by page-film", undefined]);
  });
});

describe("a film of framevise's own pages", () => {
  test("is assembled from the videos kept of its scenes", async () => {
    await keep("open", "red", 30);
    await keep("turn", "blue", 15);
    const response = await settled(() => work.assemble(film, { film: dir }));
    assert.equal(response.status, "done", JSON.stringify(response));
    const file = join(dir, `film/renders/${SLUG}-16x9.mp4`);
    assert.deepEqual((await probe(file)).video, { frames: 45, w: 64, h: 36, fps: 30 });
    const [cut] = await joins(file, [30]);
    assert.ok((cut?.pct ?? 0) > 99 && cut?.before === 0 && cut.after === 0, JSON.stringify(cut));
  });

  test("asks for a scene again whose video is gone, or whose page changed", async () => {
    const file = await keep("turn", "blue", 15);
    assert.equal(await stands("turn"), true);
    rmSync(file);
    assert.equal(await stands("turn"), false, "gone");
    await keep("turn", "blue", 15);
    write("beats/turn/index.html", "<p>another page</p>");
    assert.equal(await stands("turn"), false, "changed");
    assert.equal(await stands("open"), true, "the other scene");
    await assert.rejects(work.assemble(film, { film: dir }), (e) => {
      assert.ok(e instanceof RefusalError);
      assert.match(JSON.stringify(e.body.misses), /beat turn in 16x9 .*run framevise render turn/);
      return true;
    });
  });
});
