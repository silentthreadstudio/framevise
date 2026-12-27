/**
 * What the render of a scene leaves, by the kind of page its film pins, and a film of framevise's
 * own pages joined from the videos kept of its scenes. Nothing makes such a video here: ffmpeg does.
 */
import assert from "node:assert/strict";
import { mkdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { after, before, describe, type TestContext } from "node:test";
import type { BeatFilm, Film as FilmSpec } from "@framevise/spec";
import { type Film, openFilms } from "../../src/api/films.ts";
import { drawnPictures } from "../../src/api/process.ts";
import { createWork, type Work } from "../../src/api/work.ts";
import { runChecks } from "../../src/checks/run.ts";
import { writeRegistry } from "../../src/client/index.ts";
import {
  contentHash,
  drawnPart,
  engineWritten,
  framesStamp,
  framesStand,
  keptFrames,
  parts,
  pictureHash,
  pictureInputs,
} from "../../src/film/picture.ts";
import { readFilm } from "../../src/film/read.ts";
import { stageGraph } from "../../src/film/stages.ts";
import { renderOf } from "../../src/jobs/scene-video.ts";
import { type Journal, openJournal } from "../../src/journal/index.ts";
import { joins, probe } from "../../src/media/measure.ts";
import { RefusalError } from "../../src/process/index.ts";
import { test } from "../helpers/deadline.ts";
import { settled } from "../helpers/spawning.ts";
import { beatFilm, ffmpeg, scratch, smallFormat, smallLine, video } from "../media/fixtures.ts";
import { onGpu, page, real } from "./page-engine/helpers.ts";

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

/** A film of two scenes of one second, `a` and `b`, whose pages are `pages`. */
function twoScenes(name: string, pages: { a: string; b: string }, runners: FilmSpec["runners"]) {
  const root = join(tmp.dir, name);
  const { timeline: _, ...rest } = beatFilm({ a: 1, b: 1 }, { "16x9": smallFormat(480, 270) });
  const spec: BeatFilm = { ...rest, runners };
  const save = (path: string, text: string) => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  };
  save("film.json", JSON.stringify(spec));
  for (const [id, page] of Object.entries(pages)) {
    const roots = { "16x9": page };
    save(`beats/${id}/beat.json`, JSON.stringify({ id, triggers: {}, cues: {}, sfx: [], roots }));
    save(page, "<p>a page</p>");
  }
  /** Each scene with its clock, and its picture's hash, in a film whose scenes last so long. */
  const now = async (durs: { a: number; b: number } = { a: 1, b: 1 }) => {
    const beats = spec.beats.map((ref) => ({ ...ref, dur: durs[ref.id as "a" | "b"] }));
    const film = { ...spec, beats };
    const [a, b] = await Promise.all(
      parts(film).map(async (listed) => {
        const part = drawnPart(root, film, listed);
        const inputs = pictureInputs(root, film, part, "16x9");
        const { first, count, offset } = part;
        const hash = await contentHash(inputs, async () => false, new Map());
        return { clock: { first, count, offset }, hash, settings: inputs.settings };
      }),
    );
    assert.ok(a && b);
    return { a, b };
  };
  return { root, save, now };
}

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

describe("the picture of a scene that a page of framevise's own draws", () => {
  const OWN = { a: "beats/a/index.html", b: "beats/b/index.html" };
  const SHARED = { a: "page/index.html", b: "page/index.html" };
  const PAGE = { page: "1.0.0" };

  test("is of the scene's own time where the page lies in its folder", async () => {
    const f = twoScenes("in-own", OWN, PAGE);
    const { a, b } = await f.now();
    assert.deepEqual(a.clock, { first: 0, count: 30, offset: 0 });
    assert.deepEqual(b.clock, { first: 0, count: 30, offset: 30 });
    assert.deepEqual(b.settings, [
      ...["16x9", 480, 270, 30, [], PAGE, "beats/b", "index.html", "png"],
      ...[0, 30],
    ]);
    const later = await f.now({ a: 2, b: 1 });
    assert.equal(later.b.hash, b.hash, "it only moved");
    assert.notEqual(later.a.hash, a.hash, "it is longer");
    f.save(OWN.a, "<p>another page</p>");
    const edited = await f.now();
    assert.notEqual(edited.a.hash, a.hash);
    assert.equal(edited.b.hash, b.hash);
  });

  test("is of the film's time where scenes share the page, and of the scene's place in it", async () => {
    const f = twoScenes("in-shared", SHARED, PAGE);
    const { a, b } = await f.now();
    assert.deepEqual(a.clock, { first: 0, count: 30, offset: 0 });
    assert.deepEqual(b.clock, { first: 30, count: 30, offset: 0 });
    assert.deepEqual(b.settings, [
      ...["16x9", 480, 270, 30, [], PAGE, "page", "index.html", "png"],
      ...[30, 30],
    ]);
    assert.notEqual(a.hash, b.hash);
    const later = await f.now({ a: 2, b: 1 });
    assert.notEqual(later.b.hash, b.hash, "it moved");
    f.save(SHARED.a, "<p>another page</p>");
    const edited = await f.now();
    assert.notEqual(edited.a.hash, a.hash);
    assert.notEqual(edited.b.hash, b.hash);
  });

  test("is refused where one format's page is the scene's own and another's is shared", () => {
    const f = twoScenes("in-both", OWN, PAGE);
    const roots = { "16x9": OWN.b, "9x16": "page/tall.html" };
    const beat = { id: "b", triggers: {}, cues: {}, sfx: [], roots };
    f.save("beats/b/beat.json", JSON.stringify(beat));
    return assert.rejects(
      f.now(),
      /^RefusalError: scene b has pages in its own folder, .*page\/tall\.html/,
    );
  });

  /** Where the page of the one video at `path` stopped, as the floors are checked. */
  async function stopped(t: TestContext, name: string, pages: typeof OWN, path: string) {
    const { root, save } = twoScenes(name, pages, PAGE);
    for (const file of Object.values(pages)) {
      save(file, page("window.draw = (t) => { if (t > 0) throw new Error('here'); };"));
    }
    const png = join(tmp.dir, `${name}.png`);
    await smallLine(png, 40);
    mkdirSync(dirname(join(root, path)), { recursive: true });
    const held = ["-loop", "1", "-framerate", "30", "-t", "1", "-i", png];
    await ffmpeg([...held, "-pix_fmt", "yuv420p", join(root, path)]);
    let said = "";
    await onGpu(t, async () => {
      const origin = async () => ({});
      const [report] = await runChecks(readFilm(root), ["floors"], { origin });
      said = report?.findings.map((f) => f.message).join("\n") ?? "";
    });
    return said;
  }

  test("is asked again at the scene's own second", real, async (t) => {
    const said = await stopped(t, "own-alone", OWN, "beats/b/renders/b-16x9.mp4");
    assert.match(said, /scene b: the page's script failed at second 0\.5 /);
  });

  test("is asked again at the film's second, of one scene's video too", real, async (t) => {
    const said = await stopped(t, "shared-alone", SHARED, "beats/b/renders/b-16x9.mp4");
    assert.match(said, /\(the page's script failed at second 1\.5 /);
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
